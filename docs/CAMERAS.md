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

## OSM import pipeline (operator)

`osmium` is already installed by `deploy/setup.sh`. From a regional extract (`.osm.pbf`):

```bash
# 1. Keep only surveillance nodes and speed cameras
osmium tags-filter region.osm.pbf \
  n/man_made=surveillance n/highway=speed_camera \
  -o cams.osm.pbf --overwrite

# 2. Export to GeoJSON
osmium export cams.osm.pbf -o cams.geojson --overwrite

# 3. Import (maps OSM tags to our categories; upserts by OSM id, dedupes,
#    skips out-of-area points, and never resurrects a reviewer-rejected point)
node server/cli.js cameras:import cams.geojson
```

### Seed the whole country from the Overpass API

`cameras:import` also reads **Overpass JSON** directly, so a nationwide seed is one query plus one
import, run on the server (which has network access):

```bash
# All surveillance nodes + speed cameras in the US bounding box, as Overpass JSON
curl -s 'https://overpass-api.de/api/interpreter' --data-urlencode 'data=[out:json][timeout:900];
( node["man_made"="surveillance"](17.5,-170.0,72.0,-64.5);
  node["highway"="speed_camera"](17.5,-170.0,72.0,-64.5); );
out;' > cams-us.json

node server/cli.js cameras:import cams-us.json
```

The importer maps each node's OSM tags to a category, upserts by OSM id (re-run it to refresh),
skips points outside `CAMERA_AREA`, and never resurrects a reviewer-rejected point. OSM points
land **published but unverified** (hollow dots) for a reviewer to confirm. `cameras:import` also
accepts a plain JSON array of `{ lat, lon, type, osmId }`. Tag→category mapping lives in
`classifyOsmTags()` in `server/cameras.js` (unit-tested in `tests/cameras.test.js`).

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
