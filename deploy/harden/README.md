# deploy/harden — Phase 1 host baseline

Ready-to-run configs and scripts for the host baseline in `docs/SERVER_HARDENING.md`.
Everything here is **reviewed and run by you on the VPS** — nothing is applied remotely.

## Order

1. Read every file in this directory. The two scripts only *place* these configs.
2. Copy the repo to the VPS is already done (`/root/common-front`); `git pull` for the latest.
3. Run the non-lock-out steps:
   ```
   sudo bash deploy/harden/harden.sh
   ```
   This does: automatic security updates, nftables firewall + per-source rate cap,
   fail2ban (SSH, journal backend), journald retention caps, AIDE file-integrity,
   kernel/network sysctl hardening, `/etc/common-front/env` permission lockdown, a
   health-check timer (app/HTTPS/cert/disk), and a Caddy-HSTS presence check.
   It is idempotent — safe to re-run.
4. Apply the systemd sandbox (restarts the app, auto-rolls-back if it fails to come up):
   ```
   sudo bash deploy/harden/harden-service.sh
   ```
5. Do the manual checks below (tile container, Caddy headers/logging).
6. Only then, and carefully, run the SSH lockdown:
   ```
   sudo bash deploy/harden/harden-ssh.sh
   ```
   It creates `cfadmin` and copies your key, then **stops** and makes you confirm the new
   login works in a separate terminal before it disables root/password SSH. Keep your
   current root session open throughout.

## Files

| File | Installs to | Purpose |
|---|---|---|
| `nftables.conf` | `/etc/nftables.conf` | default-deny firewall + per-source 80/443 rate cap |
| `fail2ban-sshd.local` | `/etc/fail2ban/jail.d/sshd.local` | SSH brute-force bans from the journal (no IP file) |
| `journald-hardening.conf` | `/etc/systemd/journald.conf.d/10-hardening.conf` | cap journal size/retention |
| `sshd-hardening.conf` | `/etc/ssh/sshd_config.d/10-hardening.conf` | key-only, no root, no passwords |
| `aide-check.sh` | `/usr/local/sbin/cf-aide-check.sh` | daily integrity check → email admin |
| `cf-aide-check.{service,timer}` | `/etc/systemd/system/` | schedule the check |
| `sysctl-hardening.conf` | `/etc/sysctl.d/99-common-front.conf` | kernel/network hardening |
| `common-front-sandbox.conf` | `…/common-front.service.d/10-sandbox.conf` | systemd sandbox drop-in |
| `health-check.sh` | `/usr/local/sbin/cf-health-check.sh` | app/HTTPS/cert/disk check → email |
| `cf-health.{service,timer}` | `/etc/systemd/system/` | run the health check every 15 min |
| `caddy-security-headers.snippet` | — | headers to merge into the Caddyfile by hand |
| `harden.sh` | — | orchestrates the non-SSH steps |
| `harden-service.sh` | — | guarded systemd-sandbox apply (auto-rollback) |
| `harden-ssh.sh` | — | guarded SSH lockdown |

## Manual checks (can't be scripted blind)

**1. Tile container: localhost-only and hardened.** Docker can publish a port past the host
firewall, so verify the binding:
```
docker ps --format '{{.Names}}  {{.Ports}}'
```
It should read `127.0.0.1:PORT->...`, not `0.0.0.0:PORT->...` (Caddy proxies `/tiles` from
localhost, so no public port is needed). While you're there, re-run the container with least
privilege where its run command/compose is defined:
```
--read-only --cap-drop=ALL --security-opt=no-new-privileges -p 127.0.0.1:8081:8080
```
and keep the tileserver image current when you rebuild tiles.

**2. Caddy must not write a durable IP log.** The threat model promises no stored IP logs.
Check the Caddyfile for a `log` directive with client IPs; if logging is on, turn it off,
drop/mask `remote_ip`, or send it to a short-rotated path excluded from backups.

**3. Caddy security headers.** `harden.sh` only *checks* for HSTS. If it reported it missing,
merge `caddy-security-headers.snippet` into the site block by hand (don't blind-append — a
duplicate `header` block is an error), keep CSP in one place (the app already sends it), then
`sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`.

## Verify after running

```
ss -tlnp                              # only expected listeners (and 127.0.0.1 for the tiler)
sudo nft list ruleset                 # firewall active
sudo fail2ban-client status sshd      # jail up
systemctl list-timers cf-aide-check.timer
systemctl status unattended-upgrades
```

## Not in Phase 1

- Phase 2: signed, hash-chained security event log (`scripts/security-scan.mjs`) — after this.
- Phase 3: optional off-host, read-only AI digest.
See `docs/SERVER_HARDENING.md` for both.
