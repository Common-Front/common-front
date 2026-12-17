# Common Front — Public API & service design

Status: **steps 1-4 implemented** (read API live-ready, pending deploy). This document is the
decision record and rollout plan. The read-only `/api/v1/` surface, its field-leak snapshot tests,
boundary hardening, OpenAPI spec (`openapi.yaml`), reference (`API_REFERENCE.md`) and the zero-dep
verifying client (`clients/common-front.mjs`) are built and tested. Steps 5-6 remain optional.

Scope of v1: **read-only, verified-/published-only, area-level**, with the signed record as the
centrepiece and federation / self-hosting as the primary scaling posture. A write/ingest API is
explicitly **deferred** (see "Deferred: ingest API").

## Governing principles (the invariants)

These are non-negotiable. Every endpoint, field and future change is checked against them.

1. **No new exposure.** The public API returns *only* data the anonymous web app already receives.
   `server/domain.js` already isolates these as the `public*` projections — commented there as
   "the only shapes that ever leave the server without a reviewer login." v1 reuses those exact
   projections. If a field isn't already public in the app, it is not in the API.
2. **No greater precision or freshness than the app.** Same ~4.9 km cells, same part-of-day (never
   exact timestamps), same publish delay, same rounded counts, redacted images only. The API is a
   documented, stable, rate-limited mirror of the public surface — not a firehose with more detail.
3. **Verify, don't trust.** The high-value, low-risk core is the signed append-only record
   (`/api/record/*`). Consumers verify it cryptographically rather than trusting this server. See
   `VERIFIABLE_RECORD.md`.
4. **Decentralise the risk.** The safest "service" story is "run your own node and federate"
   (`HOST_YOUR_OWN.md`, `FEDERATION.md`). A central read API is a convenience layer, never the
   system of record, so no single operator is the chokepoint for legal pressure, DDoS or compromise.
5. **No reporter data, ever.** Reporter-scoped endpoints (receipt-gated `/api/status/*`) and
   reviewer endpoints (`/api/review/*`) are out of scope and stay out.

## What v1 exposes (read-only)

Each v1 route is a thin, versioned alias over an existing public projection. The response shapes
below are the *current* public projections (captured from the live handlers) — the audit step is to
freeze them and assert, in tests, that no additional field leaks.

| v1 route | Backed by | Returns (public fields) |
|---|---|---|
| `GET /api/v1/alerts/active` | `publicAlert` | `id, cell, status, subject, category, size, reportCount, screened, verified, firstReportedAt, updatedAt, expiresAt, retractionReason` |
| `GET /api/v1/alerts/staffing` | `staffed()` | `{ staffed }` |
| `GET /api/v1/pulse` | pulse | `{ staffed, watching (rounded to 10s), verified (rounded to 10s) }` |
| `GET /api/v1/summaries` | `publicSummary` | `id, cell, areaLabel, jurisdiction, date, partOfDay, subject{kind,label}, category, size, equipment, direction, summaryText, verifiedFields, corroboration, images (count), status, corrections, disputed, aiFlagOpen, publishedAt` |
| `GET /api/v1/summaries/:id` | `publicSummary` | one summary (same fields) |
| `GET /api/v1/summaries/:id/image/:n` | redacted evidence | the **redacted** image bytes only, published + past delay (never raw) |
| `GET /api/v1/resources/community` | `communityDirectory` | reviewer-verified hotlines / legal-aid / resource listings |
| `GET /api/v1/stats` | `stats` | verified incidents aggregated by subject × month |
| `GET /api/v1/transparency` | transparency | counters, open-queue sizes, legal-hold count, coverage, record head |
| `GET /api/v1/record/head` | `record.head` | current signed checkpoint |
| `GET /api/v1/record/log?from=N` | `record.log` | append-only signed entries from index N |
| `GET /api/v1/record/key` | `record.keys` | public verification key(s) |
| `GET /api/v1/federation` | federation | peer node list + status |
| `GET /api/v1/federation/:id/log` | federation | read-only mirror of a peer's record |
| `GET /api/v1/policy` | trimmed `meta` | service-area bounds, coarsening/delay/retention policy, limits (config only, no secrets) |

Deliberately **excluded** from v1: `/api/reports`, `/api/pow`, `/api/push/*`, all `/api/status/*`
(reporter receipt), all `/api/review/*` (reviewer auth), `/api/*/dispute`, `/api/*/suggest`,
`/api/volunteer`. These are writes, reporter-private, or reviewer-only.

## Privacy & field audit

The audit is mostly *confirmation* work, because the public-projection discipline already exists.

1. For each v1 route, confirm it calls a `public*` projector (or an equally-narrow alias) and never
   serializes a raw internal object (`store.data.reports`, `...evidence`, `...summaries[x]` whole).
2. Add a test that snapshots each public projection's key set and **fails if a new key appears** —
   so a future change to an internal object can't silently widen the public surface.
3. Re-confirm the coarsening invariants hold at the boundary: `cell` is the ~4.9 km public cell
   (never the ~1.2 × 0.6 km report cell), time is `date` + `partOfDay` (never `occurredAt`),
   images are counts in list views and redacted-only bytes in the image route, counts are rounded.
4. `GET /api/v1/policy` must be a hand-built allow-list of config values (coarsening, delays,
   retention, limits, service-area bounds, contacts) — never a dump of `config` or `process.env`.

Residual data that is *intentionally* public: coarse incident cells, part-of-day, subject
(agency/unit label), category, corroboration level, verified status, and the signed record. This is
the accountability record the project exists to publish.

## Threat model for a public API

The real risk is not a single field leak — it's that a clean, documented, queryable feed of "where
and when official activity is being reported" is easier for an adversary to mine than a web app.

- **Adversarial pattern-mining / counter-surveillance.** Mitigated by: no new precision or freshness
  (principle 2), verified-/published-only, the existing publish delay (so the feed is retrospective,
  not a live tip line), coarse cells, and rate limits that make bulk scraping slow and visible.
- **Correlation across endpoints.** Keep ids opaque and stable only within their purpose; don't add
  cross-references that let someone rebuild a finer timeline than any single public view gives.
- **Amplifying a poisoned record.** The record is append-only and signed, and everything in it has
  already passed two-reviewer verification; the API changes nothing here, but documenting it makes
  the human-review backstop more important, not less.
- **Operator as a target.** A popular central API concentrates legal/DDoS/compromise pressure — hence
  the federation-first posture (principle 4) and the verify-don't-trust record (principle 3): a
  consumer can keep working from a mirror or a peer if any one node is taken down or tampered with.

Residual risk accepted: publishing a coarse, delayed, verified accountability record is the point of
the project; v1 does not make that record more exposed than the app already does.

## Versioning & stability

- All public routes live under `/api/v1/`. The app keeps its current unversioned routes for now;
  migrating the app onto v1 is optional later work, not a blocker.
- Additive changes (new optional field, new endpoint) are allowed within v1. Removing or renaming a
  field, or narrowing semantics, requires `/api/v2/` and a deprecation window announced in
  `transparency` and the changelog.
- The OpenAPI spec (appendix) is the source of truth; the key-set tests enforce it.

## Operational hardening (before public exposure)

- **Rate limits** per source and per endpoint (the server already has a `limit()` helper and PoW on
  writes; extend coverage to the read routes and tune caps for scraping, not for normal use).
- **CORS**: permissive for GET v1 reads (`Access-Control-Allow-Origin: *`, GET/HEAD only); no CORS
  for writes.
- **Caching**: `Cache-Control` + `ETag` on list/record routes (the alert snapshot is already cached
  ~1 s server-side); make the API CDN-friendly so a traffic spike hits cache, not the store.
- **Pagination caps** on `summaries` and `record/log` (`from`/limit), with a hard maximum page size.
- **Metrics without surveillance.** Count requests per route and per coarse source bucket for abuse
  detection, but do not create a durable per-IP request log — that would build the very dossier the
  threat model warns against. Aggregate and age out fast.
- **Load test** each public route (`LOAD_TESTING.md`) before announcing it.

## Trust model: verify, don't trust

The record endpoints are the highest-value, lowest-risk part of this whole effort, because they let
a consumer *not* trust this server:

- `/api/v1/record/head`, `/record/log`, `/record/key` expose the append-only, Ed25519-signed record
  already documented in `VERIFIABLE_RECORD.md`. The in-browser verifier (`verify.html`,
  `scripts/verify-record.mjs`) already consumes them.
- Ship a tiny zero-dep client that wraps the read routes **and** re-verifies the chain + checkpoint
  signature, so integrators verify by default rather than trusting a JSON response. A tampered or
  substituted node fails verification instead of silently feeding bad data.
- Pin the public key out-of-band (publish it in the repo and the docs); the client takes an optional
  pinned key so a compromised server can't swap in its own.

## Federation-first posture

Position the central read API as a convenience, not the product. The durable service story is:

- Another community runs its own node (`HOST_YOUR_OWN.md`) and federates (`FEDERATION.md`,
  `/api/federation*`), mirroring peer records read-only.
- Consumers who need resilience read from any node or a mirror and verify the signature — no single
  operator is a chokepoint.
- This keeps "turn it into a service" from quietly turning Common Front into a central glasshouse.

## Licensing & acceptable use

- The code is AGPL-3.0. **Consuming** the public API imposes nothing. **Running a modified server**
  that offers the API over a network triggers AGPL's source-sharing obligation — call this out so
  integrators and node operators understand it.
- Publish a short acceptable-use note: the data is a coarse, delayed, verified accountability record;
  it may not be used to target, surveil, or endanger individuals or communities. (Enforceability is
  limited, but stating intent matters and supports takedowns of abusive mirrors.)

## Deferred: ingest / write API

Not in v1. Highest risk (spam, deliberate poisoning, and a central write surface that cuts against
federation). Preconditions before it is even designed:

- The v1 read API is stable, hardened and load-tested.
- A partner-key model exists for higher-trust submitters, on top of the existing PoW + per-source
  daily cap (`/api/pow` → `/api/reports`).
- The two-reviewer verification pipeline stays the unconditional backstop; no API submission is ever
  auto-published.
- A specific poisoning threat-model pass, separate from this document.

## Order of operations (rollout)

1. ~~**Finish this document**: scope, threat model, field audit, projections.~~ **Done.**
2. ~~**Freeze the contract** behind `/api/v1/` as thin aliases over the `public*` projections; add the
   key-set snapshot tests.~~ **Done** — 15 read routes + `tests/public-api.test.js`.
3. ~~**Harden the boundary**: rate limits on reads, CORS, cache/ETag, pagination caps.~~ **Done** —
   wildcard CORS + `OPTIONS`, `public, max-age=30` + ETag/304, `?limit`/`?before` cursor on
   `/summaries` with a `Link` header, 1000-cap on `/record/log`, 3,600/hr per-connection limit.
   (Abuse metrics beyond the limiter remain a later nicety.)
4. ~~**Document + client**: OpenAPI + `API_REFERENCE.md` + the zero-dep verifying client.~~ **Done** —
   `docs/openapi.yaml`, `docs/API_REFERENCE.md`, `clients/common-front.mjs` (+ `tests/client.test.js`).
5. **Real-time feed / webhooks** (optional, not started): per-area SSE/JSON feed on
   `/api/alerts/stream`, signed outbound webhooks with retry — same coarsening/delay as the app.
6. **Ingest API** (only if wanted; see Deferred).

Parallel track: polish `HOST_YOUR_OWN.md` + `FEDERATION.md` so self-hosting is the primary posture;
fold `LOAD_TESTING.md` in before each public exposure.

## Appendix: OpenAPI skeleton

Starting point for `openapi.yaml` (fill in the component schemas from the projection table above):

```yaml
openapi: 3.1.0
info: { title: Common Front Public API, version: "1.0.0", license: { name: AGPL-3.0-or-later } }
servers: [{ url: https://commonfront.app/api/v1 }]
paths:
  /alerts/active:      { get: { summary: Active area-level alerts,  responses: { "200": { description: ok } } } }
  /alerts/staffing:    { get: { summary: Reviewer staffing state,   responses: { "200": { description: ok } } } }
  /pulse:              { get: { summary: Coarse home-page counts,    responses: { "200": { description: ok } } } }
  /summaries:          { get: { summary: Verified incident summaries, responses: { "200": { description: ok } } } }
  /summaries/{id}:     { get: { summary: One summary,               responses: { "200": { description: ok }, "404": { description: not found } } } }
  /summaries/{id}/image/{n}: { get: { summary: Redacted image bytes, responses: { "200": { description: ok }, "404": { description: not found } } } }
  /resources/community:{ get: { summary: Verified community resources, responses: { "200": { description: ok } } } }
  /stats:              { get: { summary: Incidents by subject x month, responses: { "200": { description: ok } } } }
  /transparency:       { get: { summary: Accountability counters + record head, responses: { "200": { description: ok } } } }
  /record/head:        { get: { summary: Signed record checkpoint,  responses: { "200": { description: ok } } } }
  /record/log:         { get: { summary: Signed append-only entries, parameters: [{ name: from, in: query, schema: { type: integer } }], responses: { "200": { description: ok } } } }
  /record/key:         { get: { summary: Record verification key,   responses: { "200": { description: ok } } } }
  /federation:         { get: { summary: Peer nodes + status,        responses: { "200": { description: ok } } } }
  /federation/{id}/log:{ get: { summary: Peer record mirror,         responses: { "200": { description: ok } } } }
  /policy:             { get: { summary: Service-area + coarsening/retention policy, responses: { "200": { description: ok } } } }
```
