# Privacy and data practices

Principle: collect the minimum needed to verify **which agency or group, how many people, what happened, roughly where and when, and which way they were going**. Nothing more.

## What a report contains

| Field | Form stored | Why |
|---|---|---|
| Time it happened | Rounded to 15 minutes | Corroboration, summaries |
| Time it reached the server | Floored to a 4-hour window | So a stored timestamp can't be matched to a single connection |
| Area | Geohash cell, ≈1.2 × 0.6 km, computed **on the device** | Corroboration; published at ≈5 km |
| State | Two-letter code | Summaries and statistics |
| Landmark (optional) | Scrubbed free text, 120 chars | Helps reviewers match reports |
| Who | Agency or group from a curated list, or "unknown"; markings text (scrubbed) | SALUTE "Unit" |
| Size | Bucket (1, 2–5, 6–10, …) | SALUTE "Size" |
| Activity | Category + scrubbed description | SALUTE "Activity" |
| Equipment | Checklist; vehicle **count** only | SALUTE "Equipment" |
| Direction | 8 compass points / not moving / unknown | Matching independent reports. Never in alerts. |
| Evidence (optional) | Encrypted. Photo metadata removed on the device; video/audio metadata removed on the server (ffmpeg) before storage; sound tracks removed from videos marked "no sound". | Verification |
| Receipt | Stored only as a SHA-256 hash | Lets the reporter check, correct, appeal, delete |

**Never asked for:** names (of reporters or anyone else), contact details (except an optional, encrypted contact on a dispute, deleted on resolution), precise coordinates, license plates, badge numbers, device identifiers, accounts. Free-text fields can still contain a name or number someone types; the scrubber below catches many, not all.

## Scrubbing

`shared/scrub.js` runs in the browser, so the reporter sees what will be removed before submitting, and again on the server. It removes emails, links, coordinates, ID numbers, phone numbers, badge and personnel numbers, street addresses, license plates (with or without context words), social handles, and names that follow titles ("Officer …", "named …"). It is tuned to over-remove, but it is a pattern-matcher: it misses names without a title ("Maria Lopez"), apartment and unit numbers, and some plates written with a space (security audit 2026-12-05, M3). Reviewers still read every report, and the app must never tell reporters that everything identifying is removed.

## Network and logs

- IP addresses are **never stored**. A daily-rotating, memory-only HMAC of the address enforces the per-connection daily limit and tells whether two reports came from different connections (for alerts). Both are lost on restart and at midnight UTC.
- Request bodies are never logged. Operators must disable or anonymize reverse-proxy access logs.
- The CSP allows no third-party scripts, styles, fonts, or connections. The optional map tile host is the only exception.

## Real-time alerts and push

- Watched areas are stored **only on the device** (IndexedDB).
- A push subscription stores the push endpoint and up to 10 regions of ≈156 km. Pushes carry **no payload**. The device fetches active alerts and filters them locally.
- Subscriptions not renewed for 90 days, or rejected by the push service, are deleted.

## Evidence

- Each file is encrypted with its own AES-256-GCM key. That key is wrapped by the master key.
- Deletion destroys the wrapped key first (crypto-shredding), then the file. Backups of the ciphertext become unreadable.
- Only signed-in reviewers can open raw evidence, each opening is logged with a reason, and responses are `no-store`.
- Raw video and audio are never published. By default **no photos are published either** (`PUBLISH_IMAGES=0`) until the deployment has had legal review. When turned on, photos are published only as reviewer-redacted, re-encoded copies approved by a second reviewer.

## Public data

Published summaries contain: a ≈5 km cell and a general area name, date and part of day, agency or group, category, size bucket, equipment, direction, reviewer-written text, per-field verification flags, corroboration counts, redacted images, and the corrections log. They contain no reviewer names, report IDs, or reporter information.
