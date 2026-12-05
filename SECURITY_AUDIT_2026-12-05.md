# Common Front — Security Audit, second round

**Date:** 2026-12-05
**Commit audited:** `e92e92f` (live as `cf-v49` once deployed)
**Previous audit:** [SECURITY_AUDIT_2026-12-03.md](SECURITY_AUDIT_2026-12-03.md) at `b04059c`; 30 commits since.
**Scope:** the whole app (server, client, reviewer console, public v1 API, community-resource pipeline,
deploy files), the live site at commonfront.app (headers and exposed paths, checked from a browser),
and the operator's own setup on the admin laptop (what Common Front data and keys sit there,
checked by name and type only, never by reading secret values or data).
**Method:** read every server file and the parts of the client that changed; ran targeted tests for
each suspected issue; probed the live site with ordinary requests. No attack traffic was sent.

---

## Summary

The core design still holds: no accounts, coarse locations, encrypted evidence with crypto-shredding,
two-person publishing, escaped output everywhere, parameterised SQL, a tight CSP on the app itself.
Three of the earlier findings are fixed (server-side image stripping, constant-time sign-in,
the upload/withdraw race).

The new findings are mostly **outside the code paths the first audit focused on**: a third-party web
page sharing the app's origin, where secrets and data actually live (on the server and on the
admin's laptop), and what timestamps and logs held elsewhere can reveal. These matter more for this
app than any single bug, because the adversaries in the threat model are seizure, subpoena and
infiltration, not just remote attackers.

| # | Finding | Severity | Status |
|---|---|---|---|
| H1 | Map-server web pages are served on the app's own origin with no security headers | High | Fixed in `deploy/Caddyfile` (Dec 5): only tile images pass; live once deployed |
| H2 | The master key is stored on the same server as the encrypted data | High | Confirmed in deploy script; verify live |
| H3 | Production database copies, the SSH key and the registry signing key sit on the admin's laptop; the copies outlive the retention policy | High | Confirmed on the laptop |
| H4 | Exact submission times are stored for up to a year, so a report can be matched to a person through network logs held elsewhere | High | Confirmed in code |
| H5 | Reviewer sign-ins last 30 days and renew while in use; opening raw evidence needs no fresh check | High | Confirmed in code |
| M1 | Server-side photo cleaning keeps anything appended after the image, including a second image with GPS | Medium | Reproduced |
| M2 | One connection can still keep a reviewer locked out indefinitely | Medium | Confirmed in code (prior M2, half fixed) |
| M3 | The text cleaner misses most names and some plates; the app tells people they are removed | Medium | Reproduced |
| M4 | Some reports and appeals are never deleted | Medium | Confirmed in code |
| M5 | CI fails on every run, so tests and translation checks don't gate changes | Medium | Confirmed (all 26 most recent runs failed, through #110) |
| M6 | One source can fill every live-alert connection slot | Medium | Open from prior audit (L1) |
| M7 | ffmpeg, the main untrusted-file parser, still has network access | Medium | Open from prior audit (M3) |
| M8 | Red-team items still open: "unlisted group" reports can auto-alert; exact report counts are published; one reviewer can open any raw evidence | Medium | Confirmed in code |
| M9 | Reviewer-uploaded redacted images are published without server-side stripping | Medium | Confirmed in code |
| L1–L10 | Lower-severity items, below | Low / Info | |

---

## High

### H1 — Map-server pages share the app's origin with no security headers
**Where:** `deploy/Caddyfile` (`handle_path /tiles/*` → tileserver-gl on 127.0.0.1:8081). **Checked live.**

`https://commonfront.app/tiles/` returns the TileServer GL front page, and `/tiles/styles/…/` returns
its map viewer HTML. These responses come straight from the third-party tile server, so they carry
**none** of the app's headers: no Content-Security-Policy, no `frame-ancestors`, no `nosniff`, plus
`Access-Control-Allow-Origin: *`.

Because they are on `commonfront.app`, any script-injection bug in tileserver-gl's pages (that
project has had them before) runs as the app itself. Such a script could:
- read the visitor's saved report receipts and watched areas from the device, and use a receipt to
  read, correct or withdraw that report;
- if a signed-in reviewer opened the link, call every reviewer API with their session, including
  opening raw evidence, because same-origin requests carry the session cookie.

The app's own pages are well locked down; this one path bypasses all of it.

**Fix:** only proxy the tile image paths the map uses (for example `/tiles/styles/*/{z}/{x}/{y}.png`)
and return 404 for everything else under `/tiles/`. Turn off tileserver-gl's front page. Add
`Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff` and
`Cross-Origin-Resource-Policy: same-origin` to tile responses, and drop the wildcard CORS header.
Better still, serve tiles from a separate hostname (`tiles.commonfront.app`) so third-party code
never runs on the app's origin.

### H2 — The master key is stored on the same server as the encrypted data
**Where:** `deploy/setup.sh` writes `MASTER_KEY_HEX` into `/etc/common-front/env` on the data host.

Every encrypted item is protected by this one key: raw evidence, reviewers' two-factor secrets,
dispute contact details, and **volunteer applications (names and contacts of supporters)**. The
threat model's answer to server seizure is "keep the key off the data host", but the default deploy
puts it on the data host, and backups on the same disk hold everything else. Seizing the server
therefore unlocks evidence inside its retention window and the full volunteer list.

`setup.sh` warns about this, and `docs/DEPLOY.md` describes keeping the key off disk, but nothing
checks which way the live server runs.

**Fix:** decide and document how the live key is held, then make it the default: enter it at boot
from a password manager into a memory-only location (`systemd-creds` with a TPM, or a tmpfs file
written by an admin after each restart), and fail closed if it's absent. Accept that a reboot then
needs an admin. Consider a separate key for volunteer data, since that list is a target in itself.

### H3 — Production data and keys on the admin's laptop
**Where:** the admin's Mac. **Checked by file name, type and permissions only.**

- `~/CommonFront-backups/` holds two full production database copies from Dec 2. The pull script
  (`pull.sh`) deletes copies older than 7 days only **after** a successful pull. Pulls have failed
  since Dec 2 (`pull.err`: the SSH key can't be read), so the script stops before the delete step
  and these copies will outlive the 7-day backup policy indefinitely.
- These copies escape every server-side protection: a report the reporter withdrew, or that the
  sweep deleted, lives on in them. If the Mac is backed up (Time Machine, iCloud Drive), so do they.
- The production SSH private key is at `~/Downloads/cf_commonfront`, a folder many apps can read
  and that macOS itself blocks scripts from using (which is why the pulls fail).
- The federation registry signing key (`~/.common-front/registry-key.json`, with a `privateKey` field)
  is on the same laptop. Whoever holds it can sign the list of trusted servers.

The laptop is a single point that, if seized or compromised, yields database copies, server access
and the registry key together.

**Fix:** stop copying the database to a personal device; keep off-site backups encrypted to a key
that is not on the laptop (for example `age` to a hardware key), or keep them on the server only.
Delete the two Dec 2 copies now. Move the SSH key into the macOS keychain or a hardware key with a
passphrase, out of Downloads. Move the registry signing key offline (a hardware key or an encrypted
USB stick used only to sign).

### H4 — Exact submission times can tie a report to a person
**Where:** `server/domain.js` (`createdAt: iso(now())` on reports, evidence and corrections),
`server/store.js` (`audit` entries carry an exact timestamp and are kept `RETAIN_AUDIT_DAYS` = 365).

The app never stores IP addresses, but it stores the exact millisecond each report, upload,
correction and withdrawal arrived, and keeps `public report.create` audit entries for a year. The
hosting provider, the reporter's mobile carrier and their ISP all keep connection records with
timestamps. Matching "a connection to commonfront.app's address at 14:03:27" against "report X was
created at 14:03:27.512" identifies the reporter without the app ever having held their IP. The
incident time is already rounded to 15 minutes; the arrival time is not.

**Fix:** round stored arrival times for public actions to the hour (or day) and keep exact times in
memory only where the alert window needs them; store `public` audit entries at day precision; name
the hosting-provider and carrier records explicitly in the threat model. For the highest-risk
reporters, an onion service removes the network-side half of the match (see future work).

### H5 — Long-lived reviewer sessions and no re-check for raw evidence
**Where:** `server/config.js` `REVIEWER_SESSION_DAYS` = 30; `server/index.js` `reviewer()` extends the
session on every use ("an active reviewer is never logged out").

A reviewer's phone or laptop is one of the most valuable things to seize: it can open any raw
evidence. Today an unlocked device stays signed in for up to 30 days after its last use, and
indefinitely while it is used. Opening raw evidence asks only for a typed reason, not a fresh
password or code. The threat model still says "short sessions".

**Fix:** an idle timeout of hours, not days (for example 12 h), and a hard limit (for example 7 days)
regardless of activity; ask for a fresh authenticator code before opening raw evidence, at most
once every few minutes; give admins a "sign this reviewer out everywhere" command for a lost phone
(today `disable-reviewer` ends every session, but only by also disabling the account); and correct the
threat model.

---

## Medium

### M1 — Photo cleaning keeps data appended after the image
**Where:** `server/imgstrip.js` `stripJpeg()` copies everything from the start-of-scan marker to the end
of the file. **Reproduced** with a test file: GPS text in a second image appended after the first
survived the strip.

Phones routinely append data after the main JPEG: Motion Photos (a video), Ultra HDR gain maps, and
Multi-Picture Format secondary images, each of which can carry its own EXIF block with GPS. The PNG and
WebP strippers drop known metadata chunks but keep unknown ones, such as Content Credentials.

The app's own client re-encodes every photo through a canvas first, so normal use is safe. The server
strip exists precisely for modified clients and direct API use, and there it fails open.

**Fix:** stop JPEG output at the first end-of-image marker and reject files with trailing data, or
re-encode on the server; switch PNG and WebP to an allow-list of chunks needed to display the image;
add the test above to `tests/imgstrip.test.js`.

### M2 — Account lockout can still be held indefinitely
**Where:** `server/index.js` login: `limit(req, 'login')` allows 10 tries per 10 minutes per connection,
while `loginFailures` locks a **username** for 15 minutes after 5 failures.

The first audit's fix added a per-connection limit but kept the per-username lock. One connection
can send 5 bad attempts every 15 minutes, well under its own limit, and keep a known reviewer locked
out for as long as it likes. Reviewer usernames are short and guessable (first names), every reviewer
sees the others' in the console, and the review team is small.

**Fix:** lock the source, not the account. Use exponential backoff per username + source, or let a
correct password plus a correct authenticator code sign in even while the username is throttled.

### M3 — The text cleaner misses most names, and the app says it doesn't
**Where:** `shared/scrub.js`; claims in `public/i18n/en.js` (`how.s2.p`: "any names or plates you type
are stripped"), `public/js/app.js` (technical privacy list: "the server then strips names, plates and
other identifiers"), and `README.md` ("These are removed from text…").

Tested: "Officer John Smith" is caught, but "Maria Lopez", "Jose", "Ahmed", "apartment 3B" and a plate
written as "UXK 4821" are kept. Names of private people, often the victims and bystanders, therefore
reach the server and the reviewers. Reporters' text is never published, but the app tells people a
protection exists that mostly doesn't. Your copy guidelines rank this as the most dangerous kind of
error.

**Fix now:** change the claims to what's true ("the app catches some names, numbers and plates; check
your words before you send"), in all 11 languages and in the README. **Then:** widen `scrub()`
(plates after the word "plate" with spaces, unit and apartment numbers, common given names), and
show the reporter what will be kept as well as what will be removed.

### M4 — Some records are never deleted
**Where:** `server/domain.js` `sweep()`.

The sweep deletes reports by status, but three cases fall through:
- reports with status `under_appeal`;
- `verified` reports attached to a summary that is never approved (the check requires `!r.summaryId`);
- open appeals and disputes, including any encrypted contact detail.

Raw evidence still expires on its own clock, but report text, area and landmark stay indefinitely.

**Fix:** give every status a deletion rule (for example, `under_appeal` and stale drafts after
`RETAIN_UNPUBLISHED_REPORT_DAYS`, open appeals after `RETAIN_APPEALS_DAYS`), and add a test that walks
every status and asserts each is eventually swept.

### M5 — CI fails on every run
**Where:** `.github/workflows/ci.yml`. Every run shown on the Actions page, the 26 most recent through #110, failed.

The "no third-party origins in client code" step searches for any `http(s)://` string and fails on
ordinary links (the EFF guide, GitHub, the SVG namespace), and it still names `public/review.html`,
which no longer exists. So the test suite, the translation check and the no-dependency rule never
gate a change, and a real failure would be hidden among the false ones.

**Fix:** check what actually matters, meaning script, style, font, image and connect sources, instead
of every link; drop the stale file name; make the workflow required before merging; pin actions to
commit hashes.

### M6 — One source can fill every live-alert slot
**Where:** `server/alerts.js` `openStream()`. Open since the first audit (its L1).

`MAX_STREAMS` (15,000) is shared by everyone and the stream has no per-connection limit, so one source
can hold every slot and the server will turn everyone else away, at the moment a raid makes alerts
matter most. The firewall rate cap in `deploy/harden` limits new connections per second, not
concurrent ones.

**Fix:** cap concurrent streams per source (for example 4) in `openStream()`.

### M7 — ffmpeg still has network access
Open since the first audit (its M3). ffmpeg parses attacker-supplied video and is the most likely
remote-code-execution surface; it inherits the service's outbound network. **Fix:** run it with
`systemd-run --scope -p PrivateNetwork=yes` or an equivalent no-network sandbox.

### M8 — Red-team items still open
From the adversarial threat model (Nov 29):
- Reports about an "unlisted organized group" can still auto-alert after two reports from different
  connections (`alerts.js` `subjectKey`). They should always need a reviewer.
- Summaries publish the exact number of firsthand reports (`corroboration.firsthandReports`). In a
  small area, "1 report" points at the reporter; publish "2 or more" instead.
- Any active reviewer can open any raw evidence alone. A second reviewer's approval, a probation tier
  for new reviewers, and public counts of evidence opens were proposed and not built.

### M9 — Published redacted images are not stripped on the server
**Where:** `server/domain.js` `addRedactedImage()`. When `PUBLISH_IMAGES=1`, a reviewer-uploaded image is
published as received. The console produces it through a canvas, which drops metadata, but the server
doesn't enforce it. An image from an external editor could carry the reviewer's own location to the
public. **Fix:** run `stripImageMetadata()` here too, with the M1 fix.

---

## Low and informational

- **L1 — Push services can link devices to the app.** The server stores each push endpoint with its
  watched regions; reviewer endpoints are stored with usernames. Apple, Google or Mozilla can map an
  endpoint to a device and account, so a server seizure plus a request to them identifies which
  devices use the app, and which belong to reviewers. Pushes carry no content, but delivery timing
  correlates with new reports. Name this in the threat model; consider dropping usernames from
  reviewer push records.
- **L2 — The public "staffed" signal helps attackers time fake alerts.** `/api/pulse`, `/api/v1/pulse`
  and the coverage percentages show when no one can retract an alert. This trade-off for honesty with
  users should be written down; consider holding auto-alerts for screening when nobody is on duty.
- **L3 — Raw evidence is decoded on reviewers' everyday browsers.** Video is remuxed (`-c copy`), not
  re-encoded, so attacker-crafted media reaches reviewers' device decoders. Advise a separate browser
  profile for the console, or transcode instead of copying.
- **L4 — Translation files are inserted as HTML** with no check for scripts or event handlers (open
  since the first audit). Extend `scripts/check-i18n.mjs` to reject them.
- **L5 — The federation registry signature isn't checked at runtime** (open since the first audit;
  low while there is one server).
- **L6 — The older public read endpoints are unthrottled**; only `/api/v1/*` is rate-limited.
- **L7 — Quick Exit can't erase browser history or the home-screen icon.** It clears everything the app
  controls, but someone looking at the phone can still see the site in history. Tell users plainly in
  Your safety.
- **L8 — Withdrawal destroys evidence even under a confirmed legal hold.** Reporter control is a
  deliberate choice, but it should be a documented one, cleared with counsel.
- **L9 — SSH account state is unclear.** The backup script and the deploy instructions use `root@`;
  `deploy/harden/harden-ssh.sh` disables root login. Confirm which is live and align the docs.
- **L10 — Supply chain.** `setup.sh` runs a downloaded NodeSource script as root, and CI actions are
  pinned to tags, not commit hashes. Both are common practice; pinning would close the gap.

---

## Fixed since the first audit (verified in code)

- Images are stripped on the server and the "stripped" flag is set by the server, not the client (with
  the M1 gap above).
- Sign-in runs a password check even for unknown usernames, so timing doesn't reveal valid names.
- A report withdrawn during an upload no longer leaves an orphan evidence file.
- The public v1 API is rate-limited per connection.

## Checked and sound

- **Live site headers:** strict CSP, HSTS, `nosniff`, `no-referrer`, COOP and a restrictive
  Permissions-Policy on app responses. No server banner.
- **Nothing private is exposed:** source files, config, `package.json`, deploy scripts and `.git` all
  return 404 or the app shell; the reviewer console code returns 404 without a session; reviewer APIs
  return 401.
- **Reviewer console and public app** escape every piece of report, summary, resource and dispute text
  they display; resource links must be `http(s)`.
- **Community resources:** two-person publishing, sources required, phone numbers confirmed by a
  reviewer, and auto-staging that publishes the trusted record's own details, never the submitter's.
- **Quick Exit** clears local storage, the device database, the offline cache and the push
  subscription.
- **No secrets in the repository or its history**; the laptop's development keys are git-ignored.

## Suggested order

1. **This week:** H1 (lock down `/tiles/`); M3 copy fix (stop promising what the cleaner can't do);
   delete the laptop database copies and move the SSH and registry keys (H3); confirm how the live
   master key is held (H2).
2. **Next:** H4 (coarsen stored times), H5 (shorter sessions, re-check for evidence), M1 and M9
   (strip properly), M2 (lockout), M5 (working CI).
3. **Then:** M4, M6, M7, M8, and the low items.
