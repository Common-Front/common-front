#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build a NATIONWIDE (United States) basemap on a build machine with more RAM/disk than the
# server (e.g. a laptop), then upload the result with install-us-tiles.sh. Area-level detail
# only (maxzoom 12) — all the app's map needs — so the finished file stays small to serve.
#
#   bash deploy/tiles/build-us-tiles.sh            # writes ./cf-tiles/us-region.mbtiles
#
# Needs: Docker, ~60 GB free disk, ideally >=16 GB RAM, and time (a ~13 GB download + ~30-60 min
# build). Raise the build heap on a bigger machine with:  PLANETILER_XMX=12g bash build-us-tiles.sh
set -euo pipefail

DIR="${TILE_BUILD_DIR:-$PWD/cf-tiles}"
MEM="${PLANETILER_XMX:-8g}"
PBF_URL="${PBF_URL:-https://download.geofabrik.de/north-america/us-latest.osm.pbf}"
mkdir -p "$DIR"

command -v docker >/dev/null || { echo "Docker is required (install Docker Desktop and start it)."; exit 1; }

echo "==> Downloading the US OpenStreetMap extract (~13 GB, resumes if re-run) from Geofabrik"
curl -fL -z "$DIR/us.osm.pbf" -o "$DIR/us.osm.pbf" "$PBF_URL"
ls -lh "$DIR/us.osm.pbf"

echo "==> Building vector tiles with Planetiler (OpenMapTiles schema, maxzoom 12). The long step."
docker run --rm -e JAVA_TOOL_OPTIONS="-Xmx$MEM" -v "$DIR":/data ghcr.io/onthegomap/planetiler:latest \
  --osm-path=/data/us.osm.pbf --output=/data/us-region.mbtiles \
  --maxzoom=12 --storage=mmap --nodemap-type=sparsearray --download --force

echo
ls -lh "$DIR/us-region.mbtiles"
echo "==> Done. Upload + swap it in with:"
echo "    bash deploy/tiles/install-us-tiles.sh \"$DIR/us-region.mbtiles\""
