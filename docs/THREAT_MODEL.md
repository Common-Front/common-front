# Threat model

| Adversary / risk | Goal | Mitigations | Residual risk |
|---|---|---|---|
| False or retaliatory reporter | Smear an agency or group, or trigger panic | Firsthand attestation; org-only subjects; PoW + daily limit; independence check for alerts; per-field verification; two-person publication; public disputes | Multi-device, multi-network actors can fake independence for an *Unconfirmed* alert until a reviewer retracts it |
| Synthetic / AI-generated evidence | Plant a false report with a fabricated photo or video — or cry "AI" to discredit a true one (the liar's dividend) | We do not authenticate pixels (the privacy design strips metadata/provenance on purpose). Instead: independent-source corroboration before an alert, *Unconfirmed* by default, PoW + daily limits, human review, and public disputes. The public can flag a summary as "possible AI" **privately** — a reviewer-only reason code, never a public badge or tally — and an uninvolved reviewer decides; reviewers can revoke the AI-flag option per summary after a decision so it can't be re-flagged to manufacture doubt | A convincing fake backed by coordinated independent-looking sources can ride as *Unconfirmed* until reviewers catch it; genuine footage can still be smeared as fake off-platform. Privacy and provenance pull in opposite directions |
| Lure via fake alert | Draw counter-protesters or a crowd to a place | Alerts say "do not go"; no direction or exact location; reviewer retraction; screening guidance | Some users will ignore the warning |
| Someone trying to locate or follow an individual officer or group member | Targeting | No individual tracking; no direction or vehicles in alerts; ≈5 km cells; record delayed ≥24 h; names, plates and badge numbers scrubbed; faces redacted | Coarse area-level presence is still revealed in real time. That is the feature's cost. |
| Someone trying to identify a reporter | Retaliation | No accounts; IPs not stored; on-device location snapping; photo metadata stripped on device; video/audio metadata stripped on server (ffmpeg) before storage; receipts hashed; quick exit | Original video/audio reaches the server before cleaning; visual content itself (faces, landmarks, voices); writing style; small-community inference |
| Seizure or subpoena of the server | Bulk disclosure | Data minimization; short retention; encrypted evidence with crypto-shredding; SQLite secure_delete; backups expire after 7 days; coarse push regions; no IP logs | Data inside retention windows is exposed if the master key is also obtained. Keep the key off the data host. |
| Compromised reviewer account | Leak evidence, publish false summaries | scrypt passwords, TOTP two-factor (required in production), lockout, short sessions, password change ends other sessions; evidence-access logging; two-person rule; admin audit view | A single reviewer can release or retract an *Unconfirmed* alert |
| Malicious operator fork | Secret data collection | AGPL obliges published source for hosted modifications; CSP; transparency endpoint | Users must trust the operator to run what they publish. Reproducible builds and attestation are future work. |
| Third-party observers (tile host, push service) | Usage inference | No third-party assets; tiles optional and self-hostable; payload-less push | Push services see timing and that a device uses the app |
| Spam / DoS | Exhaust review capacity | PoW, per-connection limits on every public write and lookup, body size limits, magic-byte checks | Needs a reverse proxy with rate limiting in production |
| Key-person / single point of failure | One detention, departure, or seizure takes the whole service down or exposes its data | Two administrators with independent access; master key held by two people offline and off the data host; documented succession and legal rapid-response (see CONTINUITY.md); two-person rules keep one coerced admin from publishing falsehoods or weakening protections | Until the second admin and split key custody are actually in place, the bus factor is one. A public-facing founder is a nameable pressure point for legal and harassment pressure |

## Not yet implemented (contributions welcome)

- Automated face detection to pre-fill redaction boxes (still reviewer-confirmed)
- PostgreSQL for large deployments (SQLite is the default now)
- Passkeys/WebAuthn for reviewers (TOTP is implemented)
- Alerts survive restarts only as reviewer-screened; automatic independence is memory-only by design
- Optional content-provenance (C2PA / Content Credentials) pass-through for reporters who choose it, verified before metadata is stripped — a stronger authenticity signal without changing the privacy default
- Reproducible builds and signed releases
- Localisation (Spanish first)
