# Cameras — Phase 2: multi-source cross-referencing

Phase 1 built a single-source (OpenStreetMap) camera map. Phase 2 raises accuracy on two axes:

- **Completeness** — the union of sources catches cameras one source missed.
- **Confidence** — independent agreement across sources raises trust; single-source points stay
  unverified; points that drop out of every source get retired.

## The principle that shapes everything

Most open ALPR datasets are **downstream of OpenStreetMap**. DeFlock syncs its community submissions
*into* OSM; Pew and maxintel are OSM snapshots. So a camera that appears in both OSM and DeFlock is
usually the *same datum counted twice*, **not** two independent confirmations. True corroboration
requires genuinely independent evidence — in practice, **DeFlock community submissions not yet in
OSM**, or a reviewer-verified community report. The confidence model must distinguish "DeFlock is
mirroring OSM" from "DeFlock has a point OSM doesn't", or "2 sources agree" is an illusion.

## Data model

Each camera carries a provenance map and a derived confidence tier (`server/cameras.js`):

```
sources: { osm:       { id, firstSeen, lastSeen },
           community: { by, at },
           deflock:   { id, firstSeen, lastSeen, communityOnly } }   // 2b
confidence: 'single' | 'corroborated' | 'reviewer-verified'   // derived, never stored stale
```

`cameraConfidence(cam)`: reviewer-verified (a human confirmed) > corroborated (>= 2 independent
sources) > single. The helpers fall back to the legacy single `source` field, so the API keeps
working on un-migrated records.

## Phases

- **2a — Foundation (DONE).** `sources` attestation map + `cameraConfidence` tier (legacy-compatible),
  corroboration on import (an OSM point near a community point attaches an `osm` attestation instead
  of adding a duplicate; two distinct OSM nodes stay separate), `publicCameras`/`cameraCounts` expose
  confidence, and `migrateCameraProvenance()` + `scripts/migrate-camera-provenance.mjs` backfill
  existing records. Tests in `tests/cameras.test.js`.
- **2b — DeFlock as a second source: DROPPED (access spike, Dec 2026).** DeFlock is not an
  independent source — it is OpenStreetMap re-served. Its creator confirms it is built on OSM;
  submissions go *into* OSM (via the DeFlock app or the iD editor), and it caches OSM ALPR points to
  Cloudflare R2 + vector tiles via Overpass. There is no separate DeFlock database and no documented
  bulk export. Everything it shows is already in our complete OSM ingest, so wiring it in adds no
  completeness and gives no *independent* corroboration. The genuinely independent external sources
  are **Flock's own vendor-published data** (Flock Transparency / Planning Center links; see
  `frillweeman/flock-osm-importer`) — authoritative but ToS/legally fraught, needs legal review —
  and the **EFF Atlas of Surveillance**. The independent signal we already have is reviewer
  verification and community-corroborates-OSM (2a). `osmId` backfill still belongs here (for any
  future OSM-id-based matching) via `scripts/migrate-camera-provenance.mjs` + a fresh extract.
- **2c — QA baselines + retirement.** Pull Pew/maxintel per-state counts as a QA baseline (a CLI
  report flagging under-covered states). Add stale-tracking: a camera not seen in the latest snapshot
  of any source for N days becomes `retired` (hidden, not deleted, reviewer-verified exempt) — so we
  stop counting cameras that were removed or vandalised.
- **2d — Surfacing.** Confidence-tiered dots on the map, a provenance + retirement-queue view in the
  reviewer console, and a confidence/source breakdown on the Transparency page.

## Open questions (before 2b)

1. **DeFlock data access** — API vs bulk export, license, reachability from the server. Biggest
   unknown; spike it before committing to 2b.
2. **Corroboration threshold** — is one independent source (DeFlock community-only) enough to promote
   `single -> corroborated`, or require reviewer confirmation for that jump?
3. **Retirement window** — days / missed snapshots before auto-retiring (conservative, to avoid
   flapping as sources lag each other).

## Licensing

OSM and DeFlock are ODbL: show attribution ("(c) OpenStreetMap contributors", DeFlock credit) on the
map/transparency, and keep the derived database shareable. Pew/maxintel counts are used only as an
aggregate QA baseline (cite + link), never redistributed.
