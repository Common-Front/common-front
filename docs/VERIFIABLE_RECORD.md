<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Design: cryptographically verifiable public record

**Status:** built (foundation). The append-only, hash-chained, Ed25519-signed log, its public
endpoints, a standalone verifier and a full test suite are implemented. External anchoring and
cross-instance witnessing remain optional follow-ons.

Goal: let anyone — a reporter, a lawyer, another Common Front instance — independently verify that
a published summary was published when it claims, that nothing in the public record was silently
altered or back-dated, and that a retraction really happened. Today "you can trust this" is a
promise backed by the two-person review rule and a content-free audit log. This turns it into
something a third party can check without trusting our server.

It is the strongest answer to three things at once: AI-fake / disinformation resistance ("is this
record authentic?"), the abolitionist "can't be captured" property (a compromised operator can't
quietly rewrite history), and the transparency the app already advertises.

## What it is, in one line

An append-only, hash-chained, signed log of **public-record events only**, served at public
endpoints, with a tiny standalone verifier anyone can run.

## Scope — and the hard privacy boundary

The log contains **only data that is already public on a summary.** Never a reporter detail, a
receipt, an IP-derived value, an evidence byte or an evidence hash that could confirm a specific
file, or anything from the internal `audit` table. Each entry hashes the *public summary JSON as
served at `/api/summaries/:id`* and nothing else. This is a hard rule: the feature must not become
a side channel. A test asserts no non-public field ever appears in a log entry.

What it covers: the lifecycle of **published summaries** — published, corrected, retracted,
dispute/AI-flag resolved. What it excludes, deliberately:

- **The internal audit log** (`audit` table). It stays as-is: content-free, access-controlled at
  `/api/review/audit`, and pruned at `RETAIN_AUDIT_DAYS`. Do **not** hash-chain it — it's internal,
  and pruning is incompatible with a permanent chain.
- **Live alerts.** They are ephemeral and explicitly uncertain; a permanent chain would imply a
  permanence they must not have. Not logged.
- **Reports and evidence.** Private by construction. Not logged.

## Data model

A new, un-pruned structure (a dedicated `coll` in the `docs` store, plus a few `meta` keys). It is
separate from `audit` and is never swept by retention — it is public and tiny (one small entry per
public-record event).

```
entry = {
  seq:         <int>,            // 1-based, contiguous
  at:          <ISO8601>,        // server time of the event
  event:       "published" | "corrected" | "retracted" | "resolved",
  summaryId:   <id>,
  contentHash: <sha256 hex>,     // over canonical(public summary JSON) at this moment;
                                 //   for "retracted", the hash of the last public form
  prevHash:    <sha256 hex>      // sha256(canonical(previous entry)); genesis uses 64 zeros
}
```

- **Append-only:** a correction or retraction is a *new entry*, never an edit or delete of a prior
  one. The summary's public content may later be removed per retention, but the fact that it was
  published, its hash, and that it was retracted remain in the chain forever.
- **Chain:** `prevHash` links each entry to the last. Altering or dropping any past entry changes
  its hash and breaks every entry after it. The current head hash lives in `meta`.

## Signing (Ed25519, no new deps)

`node:crypto` does Ed25519 natively (`generateKeyPairSync('ed25519')`, `sign`/`verify`) — nothing
leaves the zero-dependency rule.

- The instance holds an Ed25519 **signing key**. At each append (or on a short timer, batched), it
  signs the current head: `checkpoint = { seq, headHash, at, sig }`.
- The **public key** is served at a stable path and also committed to the repo / printed in the
  README, so verifiers can pin it out-of-band rather than trusting whatever the server hands them.
- **Key handling:** the signing key only ever signs already-public data, so a compromise lets an
  attacker forge *log* entries — not read anything private. Still, treat it like the master key:
  keep it off disk where practical (ties into the seizure-hardening item), and support rotation
  with a published key history so old checkpoints stay verifiable after a rotation.

## Endpoints (all public, no auth)

- `GET /api/record/log` — the full chained log, paginated.
- `GET /api/record/head` — current `seq`, head hash, and latest signed checkpoint.
- `GET /api/record/key` — current and past public keys (for rotation).

## The verifier (what makes it *independent*)

A tiny standalone, zero-dependency, AGPL verifier — ship it as a static HTML page anyone can save
and run locally, and/or a CLI in `server/cli.js`. It:

1. Fetches the log and recomputes every `prevHash`; fails loudly on the first break.
2. Verifies the latest checkpoint signature against the **pinned** public key (not one fetched
   fresh from the same server).
3. Re-fetches `/api/summaries` and confirms each live summary's canonical hash still matches its
   logged `contentHash` — or, where it differs, that a later `corrected` entry explains the change.
4. Confirms retracted summaries have a `retracted` entry and were not simply made to vanish.

Because the verifier pins the key and recomputes the chain itself, the proof does not rest on CF's
server being honest at verification time.

## External anchoring (optional capstone)

Periodically publish the signed head hash somewhere external and timestamped — a public post, a
mirror on another Common Front instance, or a third-party timestamp. This closes the last gap: even
the operator can't rewind the whole log and re-sign it, because an older head hash is already
witnessed elsewhere. This dovetails with the cross-instance federation idea; start with a manual
periodic post and automate later.

## Canonical serialization (get this right or hashes won't reproduce)

Hashing needs a byte-for-byte reproducible form. Define one canonical JSON: keys sorted, no
insignificant whitespace, UTF-8, explicit handling of unicode escaping — and use the *same*
function on the server and in the verifier. Pin it with a test vector so a future refactor can't
silently change hashes. This is the most common place a scheme like this breaks.

## Wiring into the existing flow

Append a log entry from the points that already audit public-record transitions in `domain.js`:
`approveSummary` (→ `published`, after the publish delay resolves), `withdrawSummary` (→
`retracted`), and the dispute/AI-flag resolution path (→ `resolved`/`corrected`). Keep it a single
helper (`recordAppend(store, event, summary)`) so there's one place that decides what's public and
computes the hash. Extend the existing `/api/transparency` response with the head hash and latest
checkpoint so the transparency numbers and the verifiable chain live together.

## UX

A quiet, nerd-facing line in the transparency section / How page: "Verify this record yourself,"
linking the verifier and the public key. Most users won't run it; its *existence*, and that
journalists and other operators can, is the trust signal. No change to the core reporting UX.

## Tests

- Chain verifies end to end; tampering with, reordering, or deleting any entry fails verification.
- Checkpoint signature verifies against the published key; a wrong key fails.
- A correction appends a new entry; the prior entry and its hash are unchanged.
- A retraction preserves the prior published hash and adds a `retracted` entry.
- The verifier flags a live-content vs. logged-hash mismatch that has no explaining entry.
- Canonical-serialization test vector is stable.
- **Privacy:** no log entry contains any field outside the public summary shape.

## Scope guard

Public record only. Not the internal audit log, not evidence, not alerts, not reports. One helper,
three event types, three read-only endpoints, one verifier. If it grows past that, stop.


## Implementation notes (as built)

- **Module:** `server/record.js` — `canonical()`, `recordContent()` (the privacy allow-list),
  the hash chain, Ed25519 signing, and the shared `verifyChain` / `verifyCheckpoint` / `verifyLive`
  helpers. Wired into `domain.js` at `approveSummary` (`published`), `withdrawSummary`
  (`retracted`, hashed *before* the withdrawal mutates the summary so it captures the last public
  form), and the dispute-upheld branch of `resolveAppeal` (`corrected`).
- **Three events, not four.** `published` / `corrected` / `retracted`. Routine dispute open/close is
  deliberately **not** logged, and the transient `disputed` / `aiFlagOpen` flags are **excluded**
  from the hashed canonical form — so raising a dispute doesn't churn the chain or record dispute
  activity permanently. The chain tracks substantive record changes only.
- **Hash target:** `canonical(recordContent(summary))`, where `recordContent` emits exactly the
  public fields served at `/api/summaries/:id` minus those two flags. `publishedAt` is the served
  value (`publishAfter`). A test pins the canonical serialization and asserts no private field can
  appear in an entry.
- **Endpoints (public, no auth):** `GET /api/record/log` (`?from=`), `/api/record/head`,
  `/api/record/key`. `/api/transparency` also carries the current head + latest checkpoint.
- **Signing key:** Ed25519, stored at `DATA_DIR/record-key.json` (like `vapid.json`); the private
  key never leaves the server, and it only ever signs already-public data. Publish the public key
  out-of-band (README / a pinned post) so verifiers don't have to trust the server for it.
- **Verifier:** `scripts/verify-record.mjs` — self-contained, zero-dep. Pin the key for an
  independent proof:

  ```
  node scripts/verify-record.mjs https://commonfront.app <PINNED_PUBLIC_KEY_BASE64>
  ```

  It recomputes the chain from genesis, verifies the checkpoint against the pinned key, and confirms
  every live summary's canonical hash matches its logged entry (or is explained by a later one). A
  drift test keeps the verifier byte-identical to `server/record.js`.
- **Tests:** `tests/record.test.js` — canonical vector, chain integrity, tamper/delete/reorder
  detection, signature (right/wrong key), correction, retraction, the privacy boundary, live-vs-log
  reconciliation, and verifier-drift.
