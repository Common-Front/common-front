#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build a NATIONWIDE (United States) basemap on a build machine with more RAM/disk than the
# server (e.g. a laptop), then upload the result with install-us-tiles.sh. Area-level detail
# only (maxzoom 12) — all the app's map needs — so the finished file stays small to serve.
#
#   bash deploy/tiles/build-us-tiles.sh            # writes ./cf-tiles/us-region.mbtiles
#
# Runs Planetiler directly as a Java jar — no Docker required. Needs:
#   - Java 21+ (check: java -version; install: `brew install temurin` or openjdk@21)
#   - ~60 GB free disk, ideally >=16 GB RAM, and time (a ~13 GB download + ~30-60 min build)
# Raise the build heap on a bigger machine with:  PLANETILER_XMX=12g bash build-us-tiles.sh
# If you prefer Docker, set USE_DOCKER=1.
set -euo pipefail

DIR="${TILE_BUILD_DIR:-$PWD/cf-tiles}"
MEM="${PLANETILER_XMX:-8g}"
PBF_URL="${PBF_URL:-https://download.geofabrik.de/north-america/us-latest.osm.pbf}"
PLANETILER_JAR_URL="${PLANETILER_JAR_URL:-https://github.com/onthegomap/planetiler/releases/latest/download/planetiler.jar}"
mkdir -p "$DIR"

# --- auto-clean planetiler scratch on exit: node.db/feature.db are tens of GB of
# regenerable scratch. Keep the .mbtiles output and data/sources + tile_weights
# (reusable downloads). This runs on THIS build's exit only, so it never races
# another run. For leftover scratch from a crashed build, use clean-tiles-scratch.sh.
cleanup_scratch() { rm -rf "$DIR/data/tmp" 2>/dev/null || true; }
trap cleanup_scratch EXIT

echo "==> Downloading the US OpenStreetMap extract (~13 GB; resumes from where it left off if re-run) from Geofabrik"
curl -fL -C - --retry 20 --retry-delay 5 --retry-all-errors --speed-limit 2000 --speed-time 60 \
       -o "$DIR/us.osm.pbf" "$PBF_URL"   # -C - resumes; --retry + --speed-* survive network switches/stalls
ls -lh "$DIR/us.osm.pbf"

echo "==> Verifying the download against Geofabrik's MD5 (catches a corrupt/stale resume before the long build)"
if curl -fsSL -o "$DIR/us.osm.pbf.md5" "${PBF_URL}.md5"; then
  WANT=$(awk '{print $1}' "$DIR/us.osm.pbf.md5")
  if command -v md5sum >/dev/null 2>&1; then GOT=$(md5sum "$DIR/us.osm.pbf" | awk '{print $1}'); else GOT=$(md5 -q "$DIR/us.osm.pbf"); fi
  if [ -n "$WANT" ] && [ "$WANT" != "$GOT" ]; then
    echo "!! MD5 mismatch — the .osm.pbf is corrupt or stale (want $WANT, got $GOT)."
    echo "   Re-download clean:  rm \"$DIR/us.osm.pbf\" && bash $0"
    exit 1
  fi
  echo "MD5 OK ($GOT)."
else
  echo "(could not fetch .md5 to verify; continuing)"
fi

build_args=(--osm-path=/data/us.osm.pbf --output=/data/us-region.mbtiles \
  --maxzoom=12 --storage=mmap --nodemap-type=sparsearray --download --force)

if [ "${USE_DOCKER:-0}" = "1" ]; then
  command -v docker >/dev/null || { echo "USE_DOCKER=1 but Docker not found."; exit 1; }
  echo "==> Building vector tiles with Planetiler via Docker (OpenMapTiles schema, maxzoom 12)."
  docker run --rm -e JAVA_TOOL_OPTIONS="-Xmx$MEM" -v "$DIR":/data ghcr.io/onthegomap/planetiler:latest "${build_args[@]}"
else
  command -v java >/dev/null || { echo "Java 21+ is required (no Docker path). Install with: brew install temurin   (or openjdk@21), then re-run."; exit 1; }
  ver=$(java -version 2>&1 | head -1 | sed -E 's/.*version "([0-9]+).*/\1/')
  if [ -z "$ver" ] || [ "$ver" -lt 21 ] 2>/dev/null; then
    echo "Java 21+ required; found: $(java -version 2>&1 | head -1). Install Temurin 21+ (brew install temurin) and re-run."; exit 1
  fi
  if [ ! -f "$DIR/planetiler.jar" ]; then
    echo "==> Fetching planetiler.jar (latest release)"
    curl -fL -o "$DIR/planetiler.jar" "$PLANETILER_JAR_URL"
  fi
  ls -lh "$DIR/planetiler.jar"
  echo "==> Building vector tiles with Planetiler (Java, OpenMapTiles schema, maxzoom 12). The long step."
  # jar paths are local (not /data); rewrite the two path args
  jar_args=(--osm-path="$DIR/us.osm.pbf" --output="$DIR/us-region.mbtiles" \
    --maxzoom=12 --storage=mmap --nodemap-type=sparsearray --download --force)
  ( cd "$DIR" && java -Xmx"$MEM" -jar "$DIR/planetiler.jar" "${jar_args[@]}" )
fi

echo
ls -lh "$DIR/us-region.mbtiles"
echo "==> Done. Upload + swap it in with:"
echo "    bash deploy/tiles/install-us-tiles.sh \"$DIR/us-region.mbtiles\""
