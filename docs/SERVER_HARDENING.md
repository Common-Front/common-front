# Server hardening

Host-level baseline for a Common Front node. This is the infrastructure counterpart to
`docs/THREAT_MODEL.md`: the app already carries the application-layer mitigations (PoW,
per-connection limits, TOTP, two-person rule, scrubbing, crypto-shredding). This document
covers the layer under the app — the Linux host, SSH, firewall, updates, and a
tamper-evident security log — and says which threat-model row each control backs.

Status: **DRAFT for review.** Nothing here is applied automatically. Each step is a command
you run on the VPS yourself, in order, after reading it.

## Principles

1. **Data minimization extends to logs.** The threat model promises *no stored IP logs*
   (reporter-identification and seizure rows). Any control we add must not quietly create a
   durable IP trail. Where a control needs to see source IPs (fail2ban), it reads an
   ephemeral log that is never backed up and rotates in minutes — or we use a kernel-level
   control that needs no log at all.
2. **Least privilege.** The app already runs as a sandboxed non-root service. Human access
   should be non-root too, and the firewall default-deny.
3. **No new third-party trust.** Prefer what ships with Debian/Ubuntu and the kernel over a
   new daemon or an external service, matching the project's zero-dependency stance.
4. **Fail closed, and leave a record.** A control that fails should deny, not allow; and
   security-relevant events should land in a log that can't be quietly altered — the same
   guarantee the report record already gives (`docs/VERIFIABLE_RECORD.md`).
5. **Don't add an autonomous privileged agent.** See "Deliberately not doing" below.

---

## Phase 1 — Host baseline (deterministic)

Do these first; they are most of the protection. Each is independent, so you can stop and
resume between them.

### 1.1 Automatic security updates
*Backs: seizure/compromise via unpatched CVE (general hardening under every row).*

Unpatched software is the most common real-world compromise. Enable unattended security
upgrades:

```
apt-get update && apt-get install -y unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades   # choose "Yes"
```

Confirm `/etc/apt/apt.conf.d/50unattended-upgrades` keeps the security origin enabled, and
set a reboot window if you want kernel updates to take effect unattended:

```
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
```

### 1.2 Least-privilege SSH access
*Backs: compromised access; reduces the "public-facing, nameable pressure point" exposure.*

Right now you log in as `root` over a key. Move to a non-root sudo user and turn root login
off. **Do this with a second terminal open as root so you can't lock yourself out** — only
close it once the new user's sudo access is confirmed.

```
adduser --disabled-password cfadmin
usermod -aG sudo cfadmin
install -d -m 700 -o cfadmin -g cfadmin /home/cfadmin/.ssh
cp /root/.ssh/authorized_keys /home/cfadmin/.ssh/authorized_keys
chown cfadmin:cfadmin /home/cfadmin/.ssh/authorized_keys && chmod 600 /home/cfadmin/.ssh/authorized_keys
```

Test `ssh -i ~/Downloads/cf_commonfront cfadmin@80.78.26.229` and `sudo -v` in that new
session **before** continuing. Then harden `/etc/ssh/sshd_config.d/10-hardening.conf`:

```
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
AllowUsers cfadmin
```

`systemctl reload ssh` (or `sshd`). Leave the known-good session open and reconnect in a new
one to verify. Moving off port 22 cuts log noise but isn't security on its own — optional.

### 1.3 Firewall: default-deny
*Backs: reduce attack surface before seizure/DoS; "reverse proxy in production" row.*

Allow only SSH, HTTP, HTTPS inbound; deny the rest. Using nftables (ships with the kernel):

```
# /etc/nftables.conf — review before applying
table inet filter {
  chain input {
    type filter hook input priority 0; policy drop;
    ct state established,related accept
    iif "lo" accept
    ct state new tcp dport { 22, 80, 443 } accept
    ip protocol icmp accept
    ip6 nexthdr ipv6-icmp accept
  }
}
```

`nft -c -f /etc/nftables.conf` to check, then `systemctl enable --now nftables`.

> **Docker caveat (you run tileserver-gl in Docker).** Docker writes its own iptables rules
> and can publish a container port to the world *past* a host firewall. Verify the tile
> container is bound to localhost only — `docker ps` should show `127.0.0.1:PORT->...`, not
> `0.0.0.0:PORT->...`. Caddy proxies `/tiles` from localhost, so the container never needs a
> public port. If it shows `0.0.0.0`, fix the publish to `127.0.0.1:PORT` in the run/compose.

### 1.4 Rate limiting / DoS
*Backs: "Spam / DoS … needs a reverse proxy with rate limiting in production."*

The app already does PoW + per-connection limits + body-size + magic-byte checks. Add a
**kernel-level** connection-rate cap that needs no logging (so it costs no IP trail):

```
# add inside the nftables input chain, before the dport accept
tcp dport { 80, 443 } ct state new limit rate 30/second burst 60 packets accept
tcp dport { 80, 443 } ct state new drop
```

Tune the numbers to real traffic once you have some. A Caddy-layer limiter (the
`caddy-ratelimit` plugin) is an option but needs a custom Caddy build — defer unless the
kernel cap proves too blunt.

### 1.5 fail2ban — optional, and privacy-reconciled
*Backs: compromised access (SSH brute force); DoS.*

fail2ban needs to *see* source IPs to ban them, which brushes against "no stored IP logs."
Reconcile it, don't skip the thought:

- **SSH:** `sshd` auth failures go to the systemd journal, which is already volatile and
  short-lived; the default `sshd` jail reading the journal is acceptable — it observes IPs
  transiently to ban, and we don't add a durable file.
- **HTTP:** do **not** enable a Caddy/HTTP jail that requires turning on persistent access
  logging with client IPs. Prefer the kernel rate cap (1.4). If you later need an HTTP jail,
  log to a tmpfs path with a minutes-long rotation and never back it up.

```
apt-get install -y fail2ban
# /etc/fail2ban/jail.d/sshd.local
[sshd]
enabled = true
backend = systemd
maxretry = 5
bantime = 1h
```

### 1.6 Log hygiene — hold the "no IP logs" line
*Backs: reporter-identification; seizure.*

Audit what actually touches disk:

- **Caddy:** confirm access logging is off, or if on, that the client IP is omitted/masked
  and logs rotate fast and are excluded from backups. The privacy promise is only as true as
  this setting.
- **journald:** cap retention so transient IPs in auth logs don't accumulate —
  `SystemMaxUse=50M` and `MaxRetentionSec=2day` in `/etc/systemd/journald.conf`.
- Keep these out of the 7-day backups entirely.

### 1.7 Docker daemon surface
*Backs: operator-host compromise.*

Docker runs as root and is a privileged surface you only need for tiles. Keep the daemon
unexposed (no TCP socket — default), bind containers to localhost (1.3), and keep the image
updated when you rebuild tiles. Rootless Docker is a future option; not required for one
pinned tileserver image.

### 1.8 File integrity monitoring
*Backs: malicious operator fork / silent tamper; "reproducible builds are future work."*

A baseline integrity check catches unexpected changes to system binaries, the Caddyfile, or
`/opt/common-front`:

```
apt-get install -y aide
aideinit                       # builds the baseline (slow, once)
mv /var/lib/aide/aide.db.new /var/lib/aide/aide.db
# daily check via a systemd timer; report diffs to the admin out-of-band
```

Scope it to `/opt/common-front`, `/etc/caddy`, `/etc/ssh`, `/usr/bin`, `/usr/sbin`, and the
systemd unit dir. Exclude `/var/lib/common-front` (the live data dir changes constantly).

### 1.9 Key custody — reaffirm
*Backs: seizure/subpoena ("keep the key off the data host"); malicious fork.*

Confirm, don't assume:
- The **evidence master key** is not stored on the VPS (threat model requires it off-host,
  split between two people).
- The **record signing key** and **registry signing key** live off the data host where the
  design intends. The registry key is Mac-only (`~/.common-front/registry-key.json`) and must
  never reach the server or the repo.
- Backups are encrypted and expire at 7 days (already configured — verify).

---

## Phase 2 — Tamper-evident security event log

Rather than a pile of mutable `/var/log` files, give security events the same guarantee the
report record already has: an append-only, hash-chained, Ed25519-signed log
(`server/record.js`, `docs/VERIFIABLE_RECORD.md`).

Sketch:
- A small `scripts/security-scan.mjs` on a systemd timer reads the deterministic sources
  (fail2ban bans, `nft` counters, unattended-upgrades results, the AIDE diff, failed reviewer
  logins from the app's own audit view) and appends one signed entry per run:
  `{ at, bans: N, newScannerPatterns: [...], updatesApplied: [...], integrityChanges: [...] }`.
- Chained + signed, so a host intruder can't quietly delete or rewrite the trail without it
  being detectable by a standalone verifier — mirroring `scripts/verify-registry.mjs`.
- No IPs in the signed entries (counts and pattern classes only), so the log itself never
  becomes an identification trail.

This is the piece that genuinely "logs threats" — deterministic detectors in, verifiable
record out.

---

## Phase 3 — Optional AI digest (bounded, read-only, off-host)

If you want the "analyst summarizing the day" feel, do it safely:
- Runs **off the VPS** (your machine or CI), never as a privileged daemon on the host.
- Input is the **signed security log from Phase 2**, treated as untrusted text.
- Output is a **human-readable digest only** — it has no ability to run commands, change
  config, ban, or unban. A human acts on it.

This keeps attacker-controlled log text (User-Agents, paths, payloads) away from anything
with authority — the prompt-injection risk that makes an autonomous on-host agent a bad idea.

---

## Deliberately not doing: an autonomous privileged AI agent

An LLM that runs on the VPS and can act is a net loss for a security tool. It reads
attacker-controlled text (every log line is an injection surface), it's non-deterministic,
it adds a new privileged daemon to secure, and it costs money per scan. The protection comes
from the deterministic layers above; AI's only safe role here is read-only summarization of
their output, off-host (Phase 3).

---

## Threat-model mapping

| THREAT_MODEL.md row | Host controls here |
|---|---|
| Seizure or subpoena of the server | 1.1 updates, 1.2 access, 1.6 log hygiene, 1.9 key custody |
| Someone trying to identify a reporter | 1.5/1.6 no durable IP trail, 1.9 keys off-host |
| Compromised reviewer account | 1.2 SSH, 1.5 fail2ban (brute force); app TOTP/lockout already |
| Spam / DoS | 1.3 firewall, 1.4 kernel rate cap, app PoW/limits already |
| Malicious operator fork | 1.7 Docker, 1.8 AIDE, Phase 2 signed security log |
| Third-party observers (tile host) | self-hosted tiles (in progress), 1.3 localhost-only container |
| Key-person / single point of failure | 1.9 split key custody (see CONTINUITY.md) |

---

## Checklist

- [ ] 1.1 unattended-upgrades enabled
- [ ] 1.2 non-root sudo user; root + password SSH login disabled (tested, not locked out)
- [ ] 1.3 nftables default-deny; tile container bound to 127.0.0.1
- [ ] 1.4 kernel connection-rate cap in place
- [ ] 1.5 fail2ban sshd jail (journal backend); no persistent HTTP IP log
- [ ] 1.6 Caddy access logging audited; journald retention capped; excluded from backups
- [ ] 1.7 Docker daemon unexposed; image current
- [ ] 1.8 AIDE baseline built; daily check timer; admin notified out-of-band
- [ ] 1.9 evidence/record/registry keys confirmed off the data host; backups encrypted, 7-day
- [ ] Phase 2 signed security event log (after Phase 1)
- [ ] Phase 3 off-host AI digest (optional)
