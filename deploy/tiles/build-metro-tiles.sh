#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build a METRO-FOCUSED basemap from individual US state extracts, instead of the whole
# 11 GB country. Small, resilient downloads; far faster; and expandable — add states to
# STATES and re-run. Low-zoom coastlines and state outlines come from Natural Earth for the
# whole US regardless; street-level detail appears only in the states you include.
#
#   bash deploy/tiles/build-metro-tiles.sh
#   STATES="minnesota illinois california oregon district-of-columbia maryland virginia" bash deploy/tiles/build-metro-tiles.sh
#
# Needs: Java 21+, osmium-tool (brew install osmium-tool). Reuses planetiler.jar and the
# already-downloaded data/sources in cf-tiles/ if present.
set -euo pipefail

DIR="${TILE_BUILD_DIR:-$PWD/cf-tiles}"
MEM="${PLANETILER_XMX:-8g}"
BASE="https://download.geofabrik.de/north-america/us"
# Geofabrik US state slugs. Trim or extend. (DC + MD + VA = the DMV.)
# Top metros -> states: Minneapolis=minnesota, Chicago=illinois, LA=california,
# Portland=oregon, DC=district-of-columbia+maryland+virginia, NYC=new-york, Atlanta=georgia.
STATES="${STATES:-arizona california colorado district-of-columbia florida georgia illinois maryland massachusetts minnesota nevada new-jersey new-mexico new-york north-carolina oregon pennsylvania texas virginia washington}"
mkdir -p "$DIR"

# --- auto-clean planetiler scratch on exit: node.db/feature.db are tens of GB of
# regenerable scratch. Keep the .mbtiles output and data/sources + tile_weights
# (reusable downloads). This runs on THIS build's exit only, so it never races
# another run. For leftover scratch from a crashed build, use clean-tiles-scratch.sh.
cleanup_scratch() { rm -rf "$DIR/data/tmp" 2>/dev/null || true; }
trap cleanup_scratch EXIT

command -v java   >/dev/null || { echo "Java 21+ required (brew install temurin)."; exit 1; }
command -v osmium >/dev/null || { echo "osmium-tool required: brew install osmium-tool"; exit 1; }

PJAR="$DIR/planetiler.jar"
if [ ! -f "$PJAR" ]; then
  echo "==> Fetching planetiler.jar"
  curl -fL -o "$PJAR" "https://github.com/onthegomap/planetiler/releases/latest/download/planetiler.jar"
fi

PBFS=()
for st in $STATES; do
  f="$DIR/$st.osm.pbf"; url="$BASE/$st-latest.osm.pbf"
  echo "==> Downloading $st"
  curl -fL -C - --retry 20 --retry-delay 5 --retry-all-errors --speed-limit 2000 --speed-time 60 -o "$f" "$url"
  if curl -fsSL -o "$f.md5" "$url.md5"; then
    want=$(awk '{print $1}' "$f.md5")
    if command -v md5sum >/dev/null 2>&1; then got=$(md5sum "$f" | awk '{print $1}'); else got=$(md5 -q "$f"); fi
    if [ -n "$want" ] && [ "$want" != "$got" ]; then
      echo "!! $st MD5 mismatch (want $want, got $got). Delete $f and re-run."; exit 1
    fi
    echo "   MD5 OK"
  fi
  PBFS+=("$f")
done

MERGED="$DIR/metro.osm.pbf"
echo "==> Merging ${#PBFS[@]} state extract(s) -> $(basename "$MERGED")"
osmium merge --overwrite -o "$MERGED" "${PBFS[@]}"
ls -lh "$MERGED"

echo "==> Building vector tiles with Planetiler (OpenMapTiles, maxzoom 12)"
( cd "$DIR" && java -Xmx"$MEM" -jar "$PJAR" \
    --osm-path="$MERGED" --output="$DIR/us-region.mbtiles" \
    --maxzoom=12 --storage=mmap --nodemap-type=sparsearray --download --force )

echo
ls -lh "$DIR/us-region.mbtiles"
echo "==> Done. Upload + swap it in with:"
echo "    bash deploy/tiles/install-us-tiles.sh \"$DIR/us-region.mbtiles\""
