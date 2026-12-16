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
- **2b — DeFlock as a second source.** Resolve DeFlock's data access first (API vs bulk export,
  license, and whether the server's egress allowlist can reach it — the main unknown; the server and
  the operator's IP are already banned from Overpass, so a bulk export is required). Ingest through
  the same spatial matcher, flag community-only points as the independent signal, recompute
  confidence, add ODbL attribution. This is also when the existing 149k get their `osmId` backfilled
  (by coordinate match against a fresh extract) so DeFlock↔OSM dedup is precise.
- **2c — QA baselines + retirement.**
  - **QA report: DONE.** `scripts/camera-qa-report.mjs` (logic in `server/camera-qa.js`, unit-tested)
    assigns every published camera to a US state by point-in-polygon against a committed boundary
    asset (`geodata/us-states-boundaries.json`, derived once from the Natural Earth 10m admin-1
    shapefile via `scripts/derive-state-boundaries.mjs`), then reports per-state coverage by type and
    confidence, an integrity scan (invalid coords, exact-coordinate duplicates, ~11m tight clusters,
    out-of-US points), and the nationwide ALPR total against published baselines (Pew 109,577 /
    maxintel 116,655 / DeFlock 119k–143k). Read-only; run with `node scripts/camera-qa-report.mjs`
    (add `--json` for machine output). Coastal points that fall just outside the coarse boundary are
    recovered by a bounded (~11 km) nearest-vertex snap; truly offshore points stay unassigned.
    Per-state *independent* baselines aren't wired yet (DeFlock's per-state page is OSM-derived, so
    circular); the report flags states with zero cameras or zero ALPR as coverage gaps to investigate.
  - **Retirement: PENDING.** Stale-tracking so a camera not seen in the latest snapshot of any source
    for N days becomes `retired` (hidden, not deleted, reviewer-verified exempt). Must be gated on
    *seed completion* — a single missed or partial seed must never mass-retire a state's cameras.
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
