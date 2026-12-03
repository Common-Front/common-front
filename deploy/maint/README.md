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
