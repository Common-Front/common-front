# Retention policy

A sweep runs at startup and every `SWEEP_INTERVAL_MINUTES` (default 60). `node server/cli.js sweep` runs one manually. Defaults (all configurable in `server/config.js`):

| Data | Deleted |
|---|---|
| Raw evidence (photo/video/audio) | 14 days after upload, **or** 7 days after its report is closed, whichever comes first. Crypto-shredded. |
| Reports rejected or not verified | 30 days after closing |
| Reports never reviewed | 30 days after submission |
| Reports withdrawn by the reporter | Immediately, with their evidence |
| Source reports behind a published summary | 90 days after publication. The summary keeps only counts. |
| Unapproved draft summaries | 30 days if never approved or rejected; their source reports return to the rules above (audit M4) |
| Live alerts | Expire after 2 h; deleted 24 h after expiry |
| Push subscriptions | 90 days without renewal, or when the push service rejects them |
| Disputes and appeals | 365 days after resolution; an abandoned **open** appeal is also swept after 365 days, releasing any report left parked in appeal (audit M4). Optional contact is erased on resolution. |
| Audit log (no content) | 365 days |
| Reviewer sessions | On expiry (8 h) or sign-out |
| Rate-limit and source keys | Memory only; rotate daily; lost on restart |
| Database backups | 7 days (`BACKUP_RETENTION_DAYS`). Anything deleted above is gone from every backup within 7 more days. Evidence files are never backed up. |
| Published summaries and their redacted images | Kept as the public record, unless withdrawn (images deleted on withdrawal) |

## Legal holds

A hold pauses deletion for one report or summary. It requires:

1. an administrator to propose it with a documented reason (for example a preservation letter or pending litigation),
2. a **second** administrator to confirm it,
3. an expiry no later than `LEGAL_HOLD_MAX_DAYS` (default 180).

Unconfirmed proposals lapse after 7 days. The number of active holds is published at `/api/transparency`.
