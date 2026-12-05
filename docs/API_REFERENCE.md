# Common Front Public API — reference

Base URL: `https://commonfront.app/api/v1`
Machine spec: [`docs/openapi.yaml`](openapi.yaml) · Design & threat model: [`docs/PUBLIC_API.md`](PUBLIC_API.md)

The public API is **read-only** and returns only the area-level, verified-/published-only data the
anonymous web app already shows — the same ~4.9 km cells, part-of-day (never exact timestamps),
redacted images, publish delay and rounded counts. It exposes nothing finer or fresher. There is no
account, key or auth: every endpoint is public.

## Conventions

- **CORS:** every `GET` under `/api/v1` sends `Access-Control-Allow-Origin: *`; `OPTIONS` preflight
  returns `204`. `Link` and `ETag` are exposed to cross-origin readers.
- **Caching:** responses carry `Cache-Control: public, max-age=30` and an `ETag`; send
  `If-None-Match` to get a `304`.
- **Rate limit:** ~3,600 requests/hour per connection. Over it you get `429`; back off and retry.
- **Pagination:** `/summaries` takes `?limit` (default 200, max 500) and a `?before=<id>` cursor;
  when more remain the response carries a `Link: <…>; rel="next"` header. `/record/log` pages with
  `?from=<seq>` and returns at most 1000 entries per call.
- **Errors:** JSON `{ "error": "..." }` with the HTTP status (`404` not found, `429` rate limited).
- **Versioning:** additive changes stay in `v1`; a breaking change would ship as `/api/v2` with a
  deprecation window announced in `/transparency`.

## Endpoints

| Method & path | Returns |
|---|---|
| `GET /alerts/active` | Active area-level alerts |
| `GET /alerts/staffing` | `{ staffed }` — is a reviewer on duty and reachable |
| `GET /pulse` | Coarse, rounded home-page counts |
| `GET /summaries` | Verified incident summaries, newest first (paginated) |
| `GET /summaries/{id}` | One summary |
| `GET /summaries/{id}/image/{n}` | Redacted image bytes (never raw), after the publish delay |
| `GET /resources/community` | Reviewer-verified hotlines / legal-aid / resources |
| `GET /stats` | Verified incidents by subject × month |
| `GET /transparency` | Accountability counters, coverage, and the record head |
| `GET /policy` | Service-area bounds + coarsening/delay/retention policy (config only) |
| `GET /record/head` | Current signed checkpoint |
| `GET /record/log?from=N` | Append-only signed entries from `N` |
| `GET /record/key` | Record verification public key(s) |
| `GET /federation` | Peer nodes + status |
| `GET /federation/{id}/log` | Read-only mirror of a peer's record |

Field-level shapes are in `openapi.yaml`. The summary/alert fields are exactly the server's
`public*` projections; a test (`tests/public-api.test.js`) fails the build if a new field ever leaks.

## Verify, don't trust

The record endpoints are signed and append-only, so you can prove the data rather than trust this
server. Pin the public key **out-of-band** (from this repo / README), not from the server you're
checking — that independence is the whole point.

```bash
# One-file standalone check (chain + checkpoint + live content):
node scripts/verify-record.mjs https://commonfront.app <PINNED_PUBLIC_KEY_BASE64>
```

Or use the zero-dependency client, which wraps the reads and re-verifies for you:

```js
import { createClient } from './clients/common-front.mjs';

const cf = createClient('https://commonfront.app', { pinnedKey: '<BASE64_KEY>' });
const summaries = await cf.summaries();           // auto-pages the Link cursor
const proof = await cf.verifiedRecord();          // throws if the signed chain doesn't verify
console.log(proof.seq, proof.checkpointVerified); // length + whether the checkpoint signature held
```

## Acceptable use

This is a coarse, delayed, verified accountability record. Do not use it to target, surveil or
endanger individuals or communities. Consuming the API imposes no licence obligation; running a
modified server that offers it over a network triggers AGPL-3.0's source-sharing requirement.
