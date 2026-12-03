# Server auto-maintenance

Daily, unattended, failure-visible-without-email. Install on the server:

```
bash /root/common-front/deploy/maint/cf-maint-install.sh
```

Re-run after a `git pull` to refresh the scripts.

## What it sets up

| Task | When | What it does |
|---|---|---|
| **cf-backup** | 03:30 daily | App's built-in point-in-time DB backup (self-pruning per `BACKUP_RETENTION_DAYS`). Protects against corruption / a bad deploy. Not seizure — the public record + federation handle that. |
| **cf-integrity** | 03:50 daily | Independently verifies the public-record hash chain and signed registry against the live site. Catches silent tampering or corruption. |
| **cf-sweep** | 02:10 daily | Backstop for data retention. The app already sweeps every 60 min internally; this only matters if that ever stalls. |
| **unattended-upgrades** | apt schedule | Security patches only, **no automatic reboot** (you reboot when ready). |

Already handled elsewhere, not duplicated here: TLS renewal (Caddy), health checks (`cf-health`), file integrity (`cf-aide-check`), fail2ban, runtime retention.

## Seeing failures (no email)

Each task writes `/var/lib/common-front/maint/<task>.status` (`OK`/`FAIL` + timestamp) and logs to journald. The **health check** reads these and reports any `FAIL` or any task that hasn't run in >30h, through its existing alert path.

```
cat /var/lib/common-front/maint/*.status
journalctl -t cf-backup -t cf-integrity -t cf-sweep --since -2d
systemctl list-timers 'cf-*'
```

## Making the integrity check a real tamper proof (recommended)

Without pinned keys it checks the chain + live content and warns. To prove the
server has not quietly rewritten its own record, pin the keys **out-of-band**
(from `docs/FEDERATION.md` / the repo, not from the server) by adding to
`/etc/common-front/env`:

```
CF_RECORD_PUBKEY=<record public key, base64>
CF_REGISTRY_SIGNER=<registry signer key, base64>
```

Then `systemctl restart cf-integrity.service` to re-run.

## Tradeoff

`unattended-upgrades` can, rarely, break something while you are not watching.
It is scoped to security updates with **no auto-reboot** to minimise that. To
pause it: `systemctl disable --now unattended-upgrades`.

## cf-scan — security + health scanner and incident logbook

`cf-scan.sh` runs every 15 minutes (as the `commonfront` user, sandboxed like the other
units) and watches for abuse, errors, tampering and anything that looks off. What it checks:

- **App reachable** — the `/api/transparency` endpoint responds (else `CRIT app-down`).
- **Abuse / flood signals** — a large jump since the last scan in open reports, stored
  evidence, or open appeals (`WARN *-spike`); any increase in active legal holds
  (`WARN legal-hold`, since holds are rare and should be known to admins).
- **Code tampering** — the hash of the served app code (`server/`, `public/js/`,
  `public/shared/`) changed (`WARN code-changed`); confirm it matches a deploy.
- **Disk** — the data partition crossing warn/crit thresholds.
- **Backup freshness** — the newest backup older than the max age.
- **Application errors** — a spike of service errors in the journal (best-effort; needs
  journal read access).

Thresholds are all overridable in `/etc/common-front/env` (`CF_SCAN_REPORTS_DELTA`,
`CF_SCAN_DISK_WARN`, `CF_SCAN_BACKUP_MAX_H`, …).

**Privacy:** the scanner logs only **counts, states and thresholds** — never IP addresses,
report content, receipts or identities. It must never become the surveillance the app
exists to prevent.

**The incident logbook** is an append-only, content-free record of every finding:

    /var/lib/common-front/maint/incidents.log      # one line per incident: <time> <SEV> <check> <detail>
    /var/lib/common-front/maint/scan.status        # last run summary (OK / WARN / CRIT), read by the health check

A clean run writes **nothing** to the logbook — only incidents accumulate — so the file is a
true timeline of what went wrong and when. Validate it any time without writing anything: `cf-scan.sh --dry-run` (run as the app user: `sudo -u commonfront /usr/local/sbin/cf-scan.sh --dry-run`).

Review it with `tail -n 50
/var/lib/common-front/maint/incidents.log`. WARN/CRIT in `scan.status` is surfaced by the
health check alongside backup/sweep/integrity.
