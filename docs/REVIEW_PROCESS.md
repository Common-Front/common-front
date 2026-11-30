# Review, verification, corrections and appeals

## Statuses

`submitted → in_review → verified → (summary drafted) → published`
`in_review → not_verified | rejected → (appeal) → under_appeal → in_review | not_verified`
Reporters can withdraw at any point. This deletes the report and its evidence immediately.

## 1. Claim

A reviewer claims a report after declaring no personal connection to the people, place, agency, or group. The declaration is recorded in the audit log.

## 2. Verify fact by fact

The reviewer marks each SALUTE field they could **confirm**: time, area, size, activity, unit, equipment, direction. Only confirmed fields get the ✓ **Verified** marker; the rest show "Reported". The reviewer also states a basis:

- **Evidence**: photo, video, or audio supports it. The report must have evidence.
- **Independent reports**: other firsthand reports nearby in time and space agree. At least one must exist. The console lists candidates, and reviewers check that they're genuinely independent (different vantage points and details, not copied text).
- **Both**, or **Public record**: for example an agency statement or a court filing.

"Can't verify" and "Reject" require a reason the reporter can read and appeal.

## 3. Summarize

The reviewer writes a fresh, neutral summary of **conduct** (not a copy of the report) and gives a general area name. The server refuses text or area names containing identifiers. Redacted photos may be attached using the console's black-box tool, which re-encodes the image.

## 4. Approve (two-person rule)

A **different** reviewer approves. The approver must be neither the drafter nor anyone who verified the source reports. After approval, the summary becomes public once `PUBLISH_DELAY_HOURS` (default 24) has passed since the incident.

## Live alerts

These run in parallel with the record and are faster but clearly labeled. An alert is created automatically from two independent reports, or released by one reviewer screening one report. Any reviewer can mark an alert verified, or retract it with a public reason.

## Corrections and appeals

| Who | What | Decided by |
|---|---|---|
| Reporter (with receipt) | Adds corrections at any time; reviewers see them | – |
| Reporter | Appeals a "can't verify" or "reject" decision | A reviewer other than the original one |
| Anyone, including people or organizations described | Disputes a published summary (anti-spam check; optional encrypted contact) | A reviewer who did not draft, approve, or verify it |

While a dispute is open, the summary shows **Disputed — under review**. Upheld disputes add a dated public correction. A summary can also be withdrawn with a public reason. If a source report is withdrawn, its summary is flagged for re-review, or withdrawn if no sources remain.

## Safeguards against false or retaliatory reports

- Firsthand-only attestation; reports must concern an agency or an organized group from a cited list.
- A proof-of-work check on the device, plus a daily per-connection limit.
- Per-field verification instead of all-or-nothing trust.
- The two-person rule, independent appeal resolution, conflict declarations, and an audit log.
- A public dispute route for anyone affected.

**Known limits:** a determined actor with several devices and networks can fake "independent" reports. Reviewers are the backstop. See [THREAT_MODEL.md](THREAT_MODEL.md).
