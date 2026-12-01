#!/usr/bin/env bash
# Builds a self-hosted street map for the whole coverage area (SERVICE_AREA) and serves it on
# 127.0.0.1:8081 for Caddy to expose at /tiles/. No outside map service is used by visitors.
#
# Data: OpenStreetMap via Geofabrik extracts (ODbL; attribution shown on the map).
# Build: Planetiler (OpenMapTiles schema). Serve: tileserver-gl (raster PNG tiles).
# Runs in ~1.5 GB RAM (disk-backed node storage) and needs ~8 GB free disk during the build; the result is a few hundred MB.
# Re-run monthly to refresh streets.
set -euo pipefail

TILE_DIR=/var/lib/common-front-tiles
# The map covers SERVICE_AREA from /etc/common-front/env (plus a margin), so a copy of
# Common Front for another city only has to change that file.
[[ -f /etc/common-front/env ]] && { set -a; . /etc/common-front/env; set +a; }
IFS=, read -r S W N E <<< "${SERVICE_AREA:-38.40,-78.25,39.80,-76.30}"
M=0.15
BBOX_W=$(awk "BEGIN{print $W-$M}"); BBOX_S=$(awk "BEGIN{print $S-$M}"); BBOX_E=$(awk "BEGIN{print $E+$M}"); BBOX_N=$(awk "BEGIN{print $N+$M}")
# OpenStreetMap extracts to download, as Geofabrik paths (https://download.geofabrik.de/).
# Pick the smallest regions that together cover your area.
TILE_REGIONS=${TILE_REGIONS:-"north-america/us/district-of-columbia north-america/us/maryland north-america/us/virginia north-america/us/west-virginia north-america/us/pennsylvania"}

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }
mkdir -p "$TILE_DIR/src"
cd "$TILE_DIR/src"

echo "==> Downloading OpenStreetMap extracts"
files=()
for r in $TILE_REGIONS; do
  f="$(basename "$r").osm.pbf"
  if [[ -f "$f" ]]; then curl -fL -z "$f" -o "$f" "https://download.geofabrik.de/$r-latest.osm.pbf"
  else curl -fL -o "$f" "https://download.geofabrik.de/$r-latest.osm.pbf"; fi
  files+=("$f")
done

echo "==> Clipping each extract to the coverage area first (streaming, low memory)"
# Clipping before the merge keeps the whole build small, so planetiler fits on a
# modest server (a few hundred MB instead of multi-GB) and can't exhaust memory.
clips=()
for f in "${files[@]}"; do
  osmium extract -s simple --bbox "$BBOX_W,$BBOX_S,$BBOX_E,$BBOX_N" --overwrite -o "clip-$f" "$f"
  clips+=("clip-$f")
done

echo "==> Merging the small clips (streaming, low memory)"
osmium merge --overwrite "${clips[@]}" -o ../region.osm.pbf
ls -lh ../region.osm.pbf

echo "==> Building vector tiles (Planetiler, disk-backed and memory-capped so it fits small servers)"
rm -rf "$TILE_DIR/tmp" "$TILE_DIR/region.mbtiles"
# Note: these use :latest. Docker caches images locally, so a working build keeps working
# and rebuilds reuse the cached image. The only risk is pulling a changed image after a
# `docker image prune`. If you want a rebuild to be byte-for-byte reproducible, pin both
# images to the digests you last built with: `docker inspect --format='{{index .RepoDigests 0}}' <image>`.
# maxzoom 12 is area-level detail — all this map needs (it only draws coarse geohash cells),
# and it keeps the tileset small enough that coverage can grow to many states, or nationwide,
# on a small server. Raising it to 14–15 gives street-level detail at a steep cost in build
# time, disk and RAM; only do that for a small area. Tile count grows ~4x per zoom level.
docker run --rm --memory=3g -e JAVA_TOOL_OPTIONS="-Xmx1500m" -v "$TILE_DIR":/data ghcr.io/onthegomap/planetiler:latest \
  --osm-path=/data/region.osm.pbf --output=/data/region.mbtiles \
  --bounds="$BBOX_W,$BBOX_S,$BBOX_E,$BBOX_N" --maxzoom="${TILE_MAXZOOM:-12}" \
  --storage=mmap --nodemap-type=sparsearray --download --force

echo "==> Serving raster tiles on 127.0.0.1:8081 (tileserver-gl)"
docker rm -f cf-tiles >/dev/null 2>&1 || true
# --memory caps the renderer so a surge of uncached tiles can't OOM the host (no swap by
# default). 1 GB is ample for this small tileset; raise it if you cover many more states.
docker run -d --name cf-tiles --restart unless-stopped --read-only --tmpfs /tmp \
  --memory=1g --memory-swap=1g \
  -p 127.0.0.1:8081:8080 -v "$TILE_DIR":/data:ro maptiler/tileserver-gl:latest --file /data/region.mbtiles

sleep 5
echo "==> Check: this should print 'image/png'"
curl -s -o /dev/null -w '%{content_type}\n' http://127.0.0.1:8081/styles/basic-preview/12/1171/1566.png || true
cat <<DONE
If the check printed image/png, the map is live at /tiles/. If the path differs on your
tileserver-gl version, open http://127.0.0.1:8081/ (e.g. via an SSH tunnel), find the
raster tile URL for the style, and update TILE_URL in /etc/common-front/env.
DONE
