<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Design: offline report queue

**Status:** BUILT (shipped). Logic in `public/js/report-queue.js` (pure, unit-tested), wired into
`public/js/app.js` (enqueue on connectivity failure, flush on app-start + the `online` event), with
the `X-Idempotency-Key` server companion change in `server/index.js`. This was the "real feature,
separate decision" noted in `FUTURE_WORK.md`. It is the biggest gap in the core action: the person most likely to have no
signal is the one standing in front of a raid, and today a failed submit loses the report.

Goal: if a report can't be sent (offline, flaky signal, server unreachable), hold it on the
device and send it automatically when the connection returns — without weakening the privacy
model or changing what the server receives.

## Principle: queue late, send whole

Everything that protects the reporter already happens **on the device, before submit**:
location is geohash-coarsened (`shared/geohash.js`) and the text/fields are scrubbed
(`shared/scrub.js`). So a queued report holds the *same already-minimized payload* the server
would have received — no precise location, no un-scrubbed PII in the JSON. The queue stores that
finished payload plus any evidence blobs, and replays the exact submit sequence later.

## Why proof-of-work must be solved at send time, not enqueue time

`solvePow()` (`util.js`) does `GET /api/pow` for a server-issued `{challenge, difficulty}`, then
grinds a nonce in `pow-worker.js`. The challenge is server-issued and short-lived, so a PoW
solved while offline would be stale or unverifiable by the time it is sent. **The queue must
therefore NOT store a PoW.** On flush, for each queued report: fetch a fresh challenge, solve it,
then submit. This is the single most important correctness point in the design.

## Data model

Reuse the existing IndexedDB store (`util.js`: DB `common-front`, object store `kv`), the same
one `receipts` lives in and the same one `wipeLocal()` destroys. Add one key, `queue`: an array
of pending entries.

```
{
  id:        "<uuid>",        // client-generated; also the idempotency key (see below)
  payload:   { ...report },   // already scrubbed + geohash-coarsened, exactly as /api/reports wants
  evidence:  [ { blob: Blob, mime, consentBasis } ],  // Blobs store directly in IndexedDB
  createdAt: <epoch ms>,      // for expiry + display
  tries:     0                // for backoff + a give-up ceiling
}
```

IndexedDB stores `Blob`s natively, so evidence rides along without base64 bloat.

## Enqueue

In the report submit handler (`app.js`, the `/api/reports` path), wrap the network call:

- **Online and it succeeds** → unchanged (show the receipt screen as today).
- **The submit throws a network/offline error** (not a 4xx the server actually returned) →
  write the entry to `queue`, and show a distinct "saved — will send when you're back online"
  state instead of the receipt. Be honest that there is **no receipt yet**: the receipt is
  issued by the server at real submit, so correction/appeal/delete isn't possible until it sends.
- **The submit returns a 4xx** (validation, PoW rejected, etc.) → surface the error; do **not**
  queue, because replaying it will fail the same way.

Distinguish the two with a flag on `api()` errors (e.g. mark thrown `fetch` failures vs. `!res.ok`
responses) so only genuine connectivity failures queue.

## Flush

Trigger a flush attempt on: app start, the `window` `online` event, and a successful foreground
load. Flush is **sequential**, one entry at a time, newest logic unchanged per entry:

1. `solvePow()` (fresh challenge).
2. `POST /api/reports` with `{ ...payload, pow }` → receive `{ receipt }`.
3. For each evidence blob: `POST /api/status/evidence` raw, with `X-Receipt` and
   `X-Consent-Basis`, exactly as the live path does.
4. On full success: remove the entry; if the app is in the foreground, add the new receipt to the
   remembered-`receipts` list (so correction/appeal/delete works) and toast that it sent.
5. On failure: `tries++`, leave it queued, stop the run (don't hammer a down server). Apply simple
   backoff keyed off `tries`.

## Idempotency (needs a small server companion change)

The real risk: `POST /api/reports` commits server-side, then the response is lost on a dropped
connection. A naive replay double-submits. Fix: send the entry `id` as an idempotency key
(e.g. header `X-Idempotency-Key`), and have the server return the *same* receipt for a repeated
key within a window instead of creating a second report. This is a required companion change on
the server; it is small, but the feature should not ship without it.

If that server change is deferred, the conservative fallback is acceptable but worth stating
plainly: rare duplicate reports are already tolerated by the review model (reviewers corroborate
and de-duplicate independent reports), so a double-submit degrades to "two near-identical reports"
rather than anything harmful. Ship with the idempotency key if at all possible.

## Expiry and ceilings

- **Age out** entries older than a small window (propose 48h): a stale sighting helps no one and
  shouldn't linger on the device. Drop with a quiet notice if the app is open.
- **Try ceiling**: after N failed flushes (propose 10), stop retrying and mark the entry failed so
  the person can see it didn't send rather than it silently churning.
- **Size cap**: cap total queued evidence bytes (propose a few tens of MB). Over the cap, refuse
  new evidence into the queue (queue the text report alone) rather than filling the device.

## Privacy considerations (the part that needs care)

- **The JSON payload is already safe** — scrubbed and coarsened before it ever reaches the queue.
- **Evidence blobs are the sensitive at-rest content.** Queued raw photos/video sit in IndexedDB
  until sent. Mitigations, in order of preference: (a) keep the queue short-lived via the age-out
  and try-ceiling above; (b) consider encrypting queued blobs at rest under a key held only in
  memory/per-session — but weigh that against the goal of surviving an app close, which is the
  whole point of the queue. Document whichever tradeoff is chosen.
- **`wipeLocal()` / Exit / Esc-Esc-Esc destroys the queue too.** This is correct for the threat
  model: a panic wipe should leave nothing, including unsent reports. It must be stated in the UI
  so a person isn't surprised that wiping dropped a pending report. The queue deliberately does
  **not** try to survive a wipe.
- **No new network surface**: the queue replays the exact same two endpoints with the same
  headers. Nothing new is sent anywhere.

## UX states

- Submit while offline → "Saved on this phone. It'll send automatically when you're back online.
  You won't have a receipt until it sends." (new i18n keys; translate across the full set.)
- A small, honest indicator when the queue is non-empty (e.g. "1 report waiting to send").
- On successful flush → toast + the receipt becomes available in "Check a report".
- On age-out/failure → a quiet, non-alarming notice that it didn't send.

## Tests

- Enqueue on simulated `fetch` rejection; no enqueue on a 4xx.
- Flush solves a fresh PoW and replays report + each evidence blob in order.
- Idempotency: a replay with the same `id` yields the same receipt, not a second report.
- Age-out and try-ceiling drop entries as specified.
- `wipeLocal()` empties the queue.
- Round-trip a `Blob` through the `kv` store intact.

## Scope guard

This is the report path only. It is **not** background sync of alerts, **not** a general offline
mode, and **not** a message outbox. Keep it to: hold a finished report, send it when you can.
