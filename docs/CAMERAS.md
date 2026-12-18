<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Surveillance-camera map layer

A filterable overlay on the map showing the locations of **fixed, mass-tracking surveillance**,
so people can make an informed choice about where they travel. It is a heads-up, never a
guarantee: the data is incomplete, and a camera on the map may be gone, and one that is missing
may be there.

## What we map — and what we deliberately don't

We map fixed infrastructure that watches **everyone's** movements indiscriminately:

| Type (`type`) | What it is |
|---|---|
| `alpr` | Automatic license-plate readers, including Flock |
| `face` | Face-recognition cameras |
| `traffic` | Red-light and speed-enforcement cameras |
| `cctv` | General fixed CCTV pointed at public space |
| `other` | Other fixed cameras |

**We do not map gunshot-detection sensors** (ShotSpotter / SoundThinking) or anything whose
purpose is to detect a specific violent act. This feature is about privacy from *indiscriminate
tracking* — it is never a tool for evading the detection of a crime. That boundary is a
deliberate decision, baked into the code (`server/cameras.js`), not an oversight. Do not add a
category that crosses it.

## Why cameras are drawn as points (reports never are)

Reports of sightings are always shown as coarse geohash **cells**, never points, so a sighting
can't be pinned to a person. Cameras are the opposite case: they are **fixed public
infrastructure, not people**, and are already a matter of public record (the same data DeFlock
and the EFF Atlas of Surveillance publish). So they are stored and shown as exact points,
rounded to six decimal places (~0.1 m). A community submission stores only the camera's location
and a per-connection anti-abuse HMAC (`srcKey`) — never the reporter's own position, which the
"use my location" button rounds to an area centre on the device before it is used.

## Two sources

1. **OpenStreetMap import (seed).** A periodic, self-hosted import — nothing phones home. OSM
   points are published immediately with an **"unverified"** badge (a hollow dot on the map)
   until a reviewer confirms them.
2. **Community submissions.** Anyone can suggest a camera from the app (`#/report-camera`,
   PoW-gated, rate-limited). A submission is **pending** and invisible to the public until a
   reviewer **verifies** it.

## Coverage and serving

Cameras cover a **wider area than live alerts**. A surveillance map is useful anywhere, so the
camera area defaults to the whole United States (`CAMERA_AREA`), independent of the regional
alert/coverage model. Disk cost is small (a camera record is tiny), but a nationwide dataset is
too big to ship in one response, so the public map uses **viewport serving**: `GET /api/cameras`
takes a `?bbox=south,west,north,east` and returns only the published points in that box (clamped
to `CAMERA_AREA` and capped at `CAMERA_MAX_RESULTS`). The app refetches, debounced, as the map is
panned or zoomed. A request with no `bbox` returns the first `CAMERA_MAX_RESULTS` points.

## Lifecycle

```
community suggest ──▶ pending ──(reviewer verify)──▶ published + verified
                        └───────(reviewer reject)──▶ rejected
OSM import ──────────▶ published + UNverified ──(verify)──▶ published + verified
                                              └──(reject)──▶ rejected   (removed from the map)
```

A reviewer can also **reject an already-published point** to take it down (wrong, gone, or it
shouldn't be shown). A rejected OSM point is **never resurrected** by a later import.

## Seeding the map (operator)

**Where the data goes.** `cameras:import` writes to the store at `$DATA_DIR`, and prints that path
when it runs. On the live server the data lives at `/var/lib/common-front` (set in
`/etc/common-front/env`), **not** the repo's default `./data`. Load the live env first, or cameras
land in a store the running server never reads:

```bash
set -a; . /etc/common-front/env; set +a   # exports the live DATA_DIR
```

The running server loads cameras into memory at startup, so **restart it after a bulk import** to
serve the new points: `systemctl restart common-front`.

**Reliable nationwide seed (recommended).** Overpass is rate-limited and bans heavy queries — the
public `overpass-api.de` instance can ban a whole IP permanently, and mirrors are often down or
cover only one region — so seed from OpenStreetMap's own per-state extracts instead, which can't be
banned. `osmium` is installed by `deploy/setup.sh`. Set `LIVE_DATA_DIR` and the helper seeds into a
throwaway *staging* store (no contention with the running server), then backs up the live store,
stops the service, publishes the new points, restores ownership, and starts the service again — so
there is no separate migration step to forget:

```bash
sudo LIVE_DATA_DIR=/var/lib/common-front bash scripts/seed-cameras.sh                    # all 50 states + DC, priority order
sudo LIVE_DATA_DIR=/var/lib/common-front bash scripts/seed-cameras.sh maryland virginia  # or just some
```

Run it under `nohup` for an unattended nationwide seed (it takes hours — Geofabrik throttles the
download). `SERVICE` (default `common-front`) names the systemd unit. Publishing is **idempotent** —
`scripts/migrate-cameras.mjs` dedupes by OSM id (and by coordinate for points without one) and is
insert-only, so a re-run adds only what's missing and never disturbs community submissions or
reviewer decisions.

**Per-state seed manifest.** Each run records, per state, whether its extract downloaded and filtered
cleanly and how many points came in — `{ at, status, scanned, added, updated, skipped }` keyed by
state, in the store's `seedManifest` meta. `status` is `ok`, `download-failed`, `filter-failed`, or
`import-failed`; a state that is simply absent from the manifest was never seeded. The seed
accumulates this to a temp file during the run and writes it to the live store once at publish time
(`scripts/write-seed-manifest.mjs`), so it costs no extra per-state saves. This is what catches a
silent gap — e.g. a state whose Geofabrik download failed mid-run so it quietly stayed empty — and it
is the signal stale-camera **retirement** gates on: retirement only ever runs in a state whose latest
seed is `ok`, so a missed or partial seed can never mass-retire a state's cameras.

**Monthly automated seed.** `deploy/maint/cf-maint-install.sh` installs a `cf-seed.timer` that runs
the full nationwide seed on the 1st of each month at 08:00 UTC (~03:00 US Eastern, off-peak, with
jitter). It is NOT run during install — a full seed takes a few hours — so kick off the first one by
hand when ready: `systemctl start cf-seed.service` (watch `/var/lib/common-front/maint/seed.log`;
status lands in `seed.status`). Each monthly run refreshes `sources.osm.lastSeen` on every camera
still present in OSM and records the manifest, which is what makes retirement meaningful.

**Stale-camera retirement.** `scripts/retire-stale-cameras.mjs` retires OSM cameras that have
disappeared from OpenStreetMap — **DRY-RUN by default** (prints what would retire, changes nothing);
pass `--apply` to execute. A camera is stale when the latest *successful* seed of its state did not
refresh it (`sources.osm.lastSeen` predates the manifest's `at` for that state, beyond a one-day
grace). This keys off the manifest timestamp, never calendar days, so it is immune to an irregular
cadence. Exemptions: reviewer-verified cameras, community-only submissions, points outside the US,
and any camera without OSM freshness data. States without an `ok` manifest entry are gated out, and a
per-state cap (`--max-pct`, default 50%) aborts any state where too many would retire — the signature
of a partial seed. Retired cameras drop off the public map and counts but stay in the store, and a
later seed that finds the camera again reinstates it automatically.

```bash
set -a; . /etc/common-front/env; set +a
node /opt/common-front/scripts/retire-stale-cameras.mjs            # dry run — review first
node /opt/common-front/scripts/retire-stale-cameras.mjs --apply    # then execute
```

After each successful monthly seed, `cf-seed.sh` automatically appends a **dry-run** retirement
report to `/var/lib/common-front/maint/retire-candidates.log` (it never applies). Review that log;
if the candidates look right, run the `--apply` command above by hand. Applying stays a deliberate
manual step — a partial or anomalous seed should never silently retire cameras.

Retirement needs a baseline: a camera must have a seed-stamped `lastSeen` AND a *newer* successful
seed of its state before it can be judged stale. So it stays inert until at least one full seed has
run on the current code (two, to detect a disappearance). Run `scripts/migrate-camera-provenance.mjs`
once to give the existing cameras a `lastSeen` baseline so the first monthly seed can start detecting
removals immediately.

**Legacy direct seed.** Without `LIVE_DATA_DIR` the script seeds straight into `DATA_DIR` and you
restart yourself. It refuses to run unless one of the two is set, so it can't silently seed nowhere:

```bash
set -a; . /etc/common-front/env; set +a   # exports the live DATA_DIR
bash scripts/seed-cameras.sh
systemctl restart common-front            # load the new points
```

**One state / one file.** The raw steps, to import a single extract or your own file:

```bash
osmium tags-filter region.osm.pbf n/man_made=surveillance n/highway=speed_camera -o cams.osm.pbf --overwrite
osmium export cams.osm.pbf --add-unique-id=type_id -o cams.geojson --overwrite   # the flag keeps each node's OSM id
node server/cli.js cameras:import cams.geojson    # also reads Overpass JSON and plain {lat,lon,type,osmId} arrays
```

The importer maps each node's OSM tags to a category (`classifyOsmTags()` in `server/cameras.js`,
unit-tested), upserts by OSM id (re-run to refresh), skips points outside `CAMERA_AREA`, and never
resurrects a reviewer-rejected point. Imported points land **published but unverified** (hollow
dots) for a reviewer to confirm.

## Reviewer workflow

The console's **Cameras** tab shows pending submissions (Verify & publish / Reject), a counts
summary, and the live published list with a per-point **Remove**. Each card links the point on
OpenStreetMap so you can check it first. Only publish a camera in **plain public view** — never
one aimed inside a home, or that identifies a person or a vehicle.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `RETAIN_CAMERA_PENDING_DAYS` | 60 | Pending submissions older than this are swept |
| `RETAIN_CAMERA_REJECTED_DAYS` | 30 | Rejected records older than this are swept |
| `CAMERA_DEDUPE_METERS` | 30 | A new point of the same type within this distance is treated as a duplicate |
| `CAMERA_AREA` | `17.5,-170.0,72.0,-64.5` | Lat/lon box (s,w,n,e) cameras may be mapped in — US-wide by default |
| `CAMERA_AREA_NAME` | `the United States` | Shown when a submission falls outside `CAMERA_AREA` |
| `CAMERA_MAX_RESULTS` | 4000 | Max points returned per `/api/cameras` request |

## API

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/api/cameras`, `/api/v1/cameras` | public | Published points for the map |
| POST | `/api/cameras/suggest` | public (PoW) | Submit a camera → pending |
| GET | `/api/review/cameras` | reviewer | Pending + published + counts |
| POST | `/api/review/cameras/:id/verify` | reviewer | Publish a pending camera |
| POST | `/api/review/cameras/:id/reject` | reviewer | Reject / take down a camera |

## Provenance & confidence (Phase 2)

Each camera carries a `sources` map of independent attestations (`osm`, `community`, later
`deflock`) and a derived `confidence` tier — `single`, `corroborated` (>= 2 independent sources), or
`reviewer-verified`. `publicCameras` and `cameraCounts` expose it; `cameraConfidence()` in
`server/cameras.js` derives it and falls back to the legacy single `source` field for un-migrated
records. An OSM import that lands near a community point attaches an `osm` attestation to it rather
than adding a duplicate, while two distinct OSM nodes within range stay separate.

Backfill existing records once with `scripts/migrate-camera-provenance.mjs` (idempotent; not urgent,
since the read path understands legacy records). The full multi-source roadmap — DeFlock as a second
source, Pew/maxintel QA baselines, stale-camera retirement, and surfacing — is in
[CAMERAS_PHASE2.md](CAMERAS_PHASE2.md).
