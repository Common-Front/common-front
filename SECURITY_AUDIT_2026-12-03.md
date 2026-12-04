# Common Front — Independent Security Audit

**Date:** 2026-12-03
**Commit audited:** `b04059c` (matches the live `cf-b04059c` service worker)
**Scope:** Whole application — HTTP server & API, domain/review logic, crypto & the verifiable record, SQLite store, A/V pipeline, federation, the PWA client & service worker, i18n, deploy/systemd/Caddy, and the operator CLI.
**Method:** Cold read of the full source (~3k server, ~2.3k client lines), adversarial, no assumptions carried from how the code was built. Reviewed for: authn/authz & IDOR, injection (XSS/SQLi/command/SSRF/path traversal), the crypto and record chain, privacy/data-minimisation claims vs. actual code behaviour, abuse/DoS, and deployment hardening.

---

## Overall assessment

This is a **strong, security-conscious codebase** — better than most production apps of comparable size. Notably solid:

- **No injection surface found in normal operation.** Output is escaped consistently (`esc()` everywhere user data meets the DOM, including the authenticated reviewer console); SQL is fully parameterised; the one interpolated statement (`VACUUM INTO`) uses a server-controlled, quote-escaped path; `execFile` (not a shell) runs ffmpeg on server-generated temp paths; static file serving blocks `../` traversal after `normalize` + prefix check; evidence file IDs are regex-validated.
- **Crypto is textbook.** AES-256-GCM envelope encryption with per-file data keys wrapped by the master key (crypto-shred by key deletion), scrypt password hashing with `timingSafeEqual`, RFC-6238 TOTP with step-replay protection + one-time recovery codes, and an Ed25519 hash-chained public record with a standalone, out-of-band-key verifier.
- **Privacy-by-construction mostly holds in code.** Geohash coarsening is **enforced server-side** (stored precision capped at 6 regardless of a tampered client); IPs become in-memory daily-salted HMACs; web-push is payload-less with a **host allow-list that also closes SSRF**; the record content is a strict public-only allow-list.
- **Auth is sound.** Every `/api/review/*` route is gated by session + role; cookie is `HttpOnly; SameSite=Strict; Secure`; state-changing requests require a custom header (CSRF defence) and CORS is restricted to registry peers, never `*`.
- **Deployment is hardened.** `openssl rand -hex 32` master key, `root:commonfront 0640` env file, app code owned `root:root` (the service can't rewrite itself), strong systemd sandbox (caps dropped, `@system-service` seccomp, `ProtectSystem=strict`), Caddy **overwrites** `X-Forwarded-For` so client spoofing can't bypass rate limits, zero npm dependencies.

No **Critical** or clearly remote-exploitable **High** issue was found. The findings below are mostly privacy-integrity and abuse-resistance hardening.

---

## Findings (severity-ranked)

### M1 — Image metadata (EXIF/GPS) stripping is client-only and unverified; the server trusts a client header
**Severity:** Medium (privacy integrity + copy/claim gap)
**Where:** `server/index.js:206-224` (`/api/status/evidence`), `server/domain.js` `addEvidence`; stripping lives only in `public/js/media.js` (`stripImage` canvas re-encode).

Video/audio are re-encoded server-side with ffmpeg and **fail closed** (503 if ffmpeg is unavailable — good). **Images are not touched server-side**: `magicMatches` only checks magic bytes, and `metadataStripped` is taken verbatim from the `X-Metadata-Stripped` header, which the official client hardcodes to `true` for images (`app.js:811`). A modified or buggy client can therefore upload a JPEG with GPS EXIF intact, and it is stored (encrypted) and shown to reviewers labelled **"metadata stripped: yes."** The raw file is retained up to `RETAIN_RAW_EVIDENCE_DAYS` (14). The reporter's own precise location is exactly what the project promises never to keep.

*Impact:* a reporter leaks their own home/location into raw storage and to reviewers, mislabelled as stripped. Requires a non-standard client, and only reviewers (trusted) see raw evidence — but it contradicts "metadata removed before stored" and is inconsistent with the fail-closed A/V path.

*Fix:* strip image metadata server-side too (re-encode via the already-present ffmpeg, or a minimal JPEG/PNG/WebP metadata stripper), and **derive** `metadataStripped` from what the server actually did rather than trusting the header. At minimum, never set the reviewer-facing "stripped: yes" label for images from a client-supplied value.

### M2 — Reviewer login lockout is keyed only by username → targeted account-lockout DoS
**Severity:** Medium (availability of the review team)
**Where:** `server/index.js:301-311`.

`loginFailures` is keyed on `username`; 5 failures lock that account for 15 minutes. The login route has **no per-IP throttle** (the generic `limit()` isn't applied to it). An attacker who knows or guesses a reviewer username can send 5 bad attempts every 15 minutes and keep that reviewer **permanently locked out**. With a small review team this can disable review capacity during exactly the surge the system exists for.

*Fix:* add an IP-based limiter to `/api/review/login` (reuse `limit()` with a `login` bucket), and prefer throttling by source rather than locking the account — or lock the source, not the username. If account lockout is kept, make it a short backoff that doesn't let an unauthenticated party hold an account down indefinitely.

### M3 — ffmpeg (untrusted-media parser) shares the service's outbound network
**Severity:** Medium (defence-in-depth around the main RCE surface)
**Where:** `server/avstrip.js` + `deploy/common-front.service` / `deploy/harden/common-front-sandbox.conf`.

ffmpeg parsing attacker-supplied media is the single most likely remote-code-exec surface. It runs as a child of the main Node service, which must keep `AF_INET/AF_INET6` and outbound network for web-push. So a successful ffmpeg exploit inherits outbound network and could exfiltrate, despite the otherwise-excellent sandbox. (`-c copy` metadata stripping itself needs no network.)

*Fix:* run each ffmpeg invocation in an isolated scope with no network, e.g. `systemd-run --scope -p PrivateNetwork=yes -p DynamicUser=yes …`, or a tiny dedicated unit/container the main service calls. A seccomp profile scoped to ffmpeg's real syscall needs would further shrink the blast radius.

### L1 — Live SSE stream has a global connection cap but no per-IP limit
**Severity:** Low (availability)
**Where:** `server/index.js:192`, `server/alerts.js:199-213`.

`MAX_STREAMS` (15000) is global and `/api/alerts/stream` isn't passed through `limit()`. One client can open many concurrent streams and consume the global budget, causing the 503 load-shed to fire for everyone. (Partly bounded by `LimitNOFILE`/`MemoryMax`, but those don't stop one source from monopolising slots.)

*Fix:* cap concurrent streams per source key (and/or count opens in a short window via `limit()`), well below the global ceiling.

### L2 — Username enumeration via login timing
**Severity:** Low (amplifies M2)
**Where:** `server/index.js:306-312`.

When the username doesn't exist, `fail()` returns immediately; when it exists, `verifyPassword` runs scrypt first — a measurable timing difference reveals valid usernames. Usernames aren't the security boundary (password + TOTP are), but combined with M2 this tells an attacker exactly which accounts to lock.

*Fix:* run a dummy scrypt verification on the no-such-user path so both branches take comparable time.

### L3 — Client-side federation routing trusts the origin-served registry without verifying its signature
**Severity:** Low today (single node); latent for multi-node
**Where:** `public/js/federation.js:27-33` (and `server/mirror.js:19-31` folds the registry without a runtime signature check).

The registry is Ed25519-signed and there's a standalone verifier, but neither the client nor the server verifies that signature **at runtime** — they fold `public/data/registry.json` as served. `routeBase()` can then send a reporter's submission to a peer origin. With one node this is moot (the serving origin already receives everything). For multi-node, a compromised/malicious node could rewrite routing and stream origins for its own users.

*Fix:* before trusting routing/stream origins, verify the registry checkpoint against a key **pinned in the client bundle** (shipped with the app, not fetched), and have the server verify it on load too. Pin per-node `recordKey` acceptance to signed registry entries.

### L4 — Translation files are rendered as HTML (contributor/supply-chain XSS surface)
**Severity:** Low (no end-user vector)
**Where:** `public/js/i18n.js:32,64` + all `data-i18n` sinks; `_`-prefixed `t()` vars are injected raw by design.

Locale JSON values are inserted via `innerHTML` (they intentionally contain markup). End-user input never reaches these, but a tainted or compromised locale file — including machine-translated ones from contributors — is a stored-XSS vector across every page.

*Fix:* validate locale files at build/deploy (extend `scripts/check-i18n.mjs` to reject `<script`, `on*=`, `javascript:`, and unexpected tags), or render translations as text except an explicit safe-tag allow-list. Treat locale PRs as code review.

### Info — hardening notes
- **Crypto-shred vs. backups (`store.js:63-67,174-187`):** ciphertext `.bin` files are unlinked immediately and never backed up (good — the wrapped key alone is useless). The wrapped key does persist in SQLite DB backups for `BACKUP_RETENTION_DAYS` (7); since the ciphertext is gone, the shred still holds. Worth stating the 7-day window explicitly in `docs/RETENTION.md`. Note `fs.unlinkSync` is not a secure wipe of the `.bin` (recoverable from disk until overwritten); `secure_delete=ON` covers DB rows but not the evidence files.
- **`TRUST_PROXY` fragility (`index.js:95-98`):** rate-limit/report-cap correctness depends on `TRUST_PROXY=1` **and** Caddy overwriting XFF. Correct as deployed by `setup.sh`, but a self-hoster who fronts the app differently (or drops the env) silently collapses every limit to one global bucket. Consider a boot-time sanity check (warn if `TRUST_PROXY=1` but no XFF arrives, or vice-versa) and a prominent note in `docs/HOST_YOUR_OWN.md`.
- **Receipt lookup uses `===` on the stored hash (`domain.js:174`):** not timing-safe, but it compares SHA-256 of a ~100-bit secret, so the timing leak doesn't help recover the receipt. No action needed; noted for completeness.

---

## What I verified as sound (no action needed)

- Output escaping across **all** views including the reviewer console (descriptions, markings, notes, appeal/dispute text, summary text, area labels, volunteer applications, audit targets).
- Parameterised SQLite throughout; path-traversal defence on static serving and evidence IDs.
- Envelope encryption, crypto-shred flow, scrypt, TOTP replay protection, recovery codes.
- Ed25519 record chain + canonical JSON + independent verifier; rollback/equivocation guards in the mirror.
- AuthZ on every reviewer/admin route; CSRF (custom header + SameSite); restricted CORS.
- Web-push: payload-less, endpoint host allow-list (SSRF-safe), VAPID signing.
- Server-side geohash coarsening (privacy floor can't be lowered by the client).
- No `eval`/`Function`/shell-exec of user input; no secrets committed; no `process.env` in client code; zero npm dependencies.
- systemd sandbox, file permissions, master-key generation, firewall, Caddy XFF overwrite.

---

---

## Addendum — deep exploit-focused pass (2026-12-03, second pass)

A second pass specifically hunting exploitable vulnerabilities: proof-of-work bypass/replay/downgrade, auth bypass & IDOR, concurrency/TOCTOU, the auto-alert independence check, and the files not fully exercised the first time (`map.js`, `pow-worker.js`, the maint/harden scripts, the test suite). **No new High or Critical.** New lower-severity items:

### V-A — Evidence-upload vs. withdraw race leaves an un-shredded orphan blob
**Severity:** Low (self-inflicted window; data stays encrypted)
**Where:** `server/index.js:206-224` (`await stripAV` yields), `server/domain.js:206-239` (`addEvidence` validates the *passed-in* report object), `server/domain.js:266-282` (`withdrawReport` deletes the report and shreds only the evidence IDs present at that instant).

The evidence handler captures the `report` reference, then `await stripAV(...)` (ffmpeg — up to the 120 s timeout for video). If the reporter withdraws the same report during that await, `withdrawReport` deletes it from `store.data.reports` and crypto-shreds the evidence that existed then. When ffmpeg returns, `addEvidence` still sees the stale object's status as `in_review`, so its checks pass and it writes a **new** encrypted blob + `wrappedKey` that the just-run shred never touched. The blob references a now-deleted report and survives until the age-based retention sweep. It narrows the "withdrawal deletes evidence immediately" guarantee in that window. (Requires the reporter to race their own two actions.)

*Fix:* after the await, before persisting, re-check `store.data.reports[report.id]` still exists (bail + discard if not); and/or have the retention sweep delete any evidence whose `reportId` is no longer present (orphan GC).

### V-B — Unauthenticated public GET endpoints have no app-level rate limit
**Severity:** Low / Info (generic L7 DoS / scraping)
**Where:** `server/index.js` — `limit()` is applied to `pow`, `push`, `status`, `evidence`, `dispute`, `volunteer`, but **not** to `/api/summaries`, `/api/summaries/:id`, `/api/alerts/active`, `/api/record/log`, `/api/record/head`, `/api/transparency`, `/api/stats`, `/api/pulse`, `/api/meta`, `/api/federation*`.

These are public by design, but unthrottled; `/api/record/log?from=` can return a large payload and is a cheap amplification target. Caddy's connection-rate cap is the only backstop.

*Fix:* add a light per-source limiter (or a cheap global token bucket) to the heavier public reads, or configure a Caddy `rate_limit` for GET `/api/*`. Consider short-TTL caching for `/api/record/log` and `/api/summaries`.

### V-C — Any active reviewer can open any raw evidence / screen any alert (by design)
**Severity:** Info (intended, audited — flagged so it's a conscious decision)
**Where:** `server/index.js:423-432` (`/api/review/evidence/:id`), `433-447` (screen/verify/retract).

Opening raw evidence isn't restricted to the reviewer who claimed the report — any active reviewer can, with a logged reason. Likewise any on-duty reviewer can screen/verify/retract alerts. This matches the trust model (vetted reviewers, append-only audit of every raw-evidence open), so it's noted rather than flagged. If the reviewer pool grows, consider scoping raw-evidence access to the claimer + admins.

### Confirmed robust (attempted, found no issue)
- **No TOCTOU / race in the review workflow.** Every state-changing handler does `await json(req)` and then runs the domain mutation **and** `store.save()` synchronously with no `await` between — so on Node's single thread the mutate-then-persist section is effectively atomic. Concurrent claims/approvals/holds can't interleave. (The one exception is V-A, where an `await` sits between fetching the report and writing evidence.)
- **PoW can't be bypassed or weakened.** Challenges are per-process-HMAC-signed, single-use (`usedChallenges`), 15-min expiry; the server enforces **its own** `POW_DIFFICULTY_BITS` and ignores any client-supplied difficulty; `/api/pow` issuance is itself rate-limited; the daily report cap counts only successful creates (a failed `createReport` doesn't consume quota). PoW is a cost control; the per-IP daily cap is the hard backstop.
- **CORS is registry-derived, never wildcard**; preflight for a non-peer origin returns 403.
- **Client `map.js` / `pow-worker.js`:** map labels render via canvas `fillText` (not HTML); tile URLs are operator config; the one legend `innerHTML` uses only computed CSS values and static strings. No injection.
- **Infra:** nftables default-deny with per-source 80/443 rate caps; sshd publickey-only, root login off, `AllowUsers cfadmin`, `MaxAuthTries 4`; `cf-scan.sh` is content-free with no shell-injection path (its `node -e` probe emits only counts; state is written solely by the app user).

---

## Suggested priority order

1. **M1** (image EXIF server-side strip + derive the flag) — directly touches the core privacy promise.
2. **M2** + **L2** (login IP throttle + constant-time user lookup) — protects review capacity.
3. **M3** (network-isolate ffmpeg) — shrinks the main RCE blast radius.
4. **L1** (per-source SSE cap), **L4** (locale validation in CI), **L3** (pin + verify the registry client-side before multi-node launch).
