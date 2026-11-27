#!/usr/bin/env bash
# Builds a self-hosted street map for the whole coverage area
# (Hagerstown and Frederick to Baltimore, DC and Northern Virginia) and serves it on
# 127.0.0.1:8081 for Caddy to expose at /tiles/. No outside map service is used by visitors.
#
# Data: OpenStreetMap via Geofabrik extracts (ODbL; attribution shown on the map).
# Build: Planetiler (OpenMapTiles schema). Serve: tileserver-gl (raster PNG tiles).
# Needs ~4 GB RAM and ~5 GB disk during the build; the result is a few hundred MB.
# Re-run monthly to refresh streets.
set -euo pipefail

TILE_DIR=/var/lib/common-front-tiles
# south,west,north,east — keep in sync with SERVICE_AREA (plus a margin)
BBOX_W=-78.40; BBOX_S=38.30; BBOX_E=-76.20; BBOX_N=39.90
STATES="district-of-columbia maryland virginia west-virginia pennsylvania"

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }
mkdir -p "$TILE_DIR/src"
cd "$TILE_DIR/src"

echo "==> Downloading OpenStreetMap extracts"
for s in $STATES; do
  curl -fL -z "$s.osm.pbf" -o "$s.osm.pbf" "https://download.geofabrik.de/north-america/us/$s-latest.osm.pbf"
done

echo "==> Clipping each to the coverage area and merging"
parts=()
for s in $STATES; do
  osmium extract --overwrite -b "$BBOX_W,$BBOX_S,$BBOX_E,$BBOX_N" "$s.osm.pbf" -o "clip-$s.osm.pbf"
  parts+=("clip-$s.osm.pbf")
done
osmium merge --overwrite "${parts[@]}" -o ../region.osm.pbf

echo "==> Building vector tiles (Planetiler)"
docker run --rm -e JAVA_TOOL_OPTIONS="-Xmx3g" -v "$TILE_DIR":/data ghcr.io/onthegomap/planetiler:latest \
  --osm-path=/data/region.osm.pbf --output=/data/region.mbtiles \
  --bounds="$BBOX_W,$BBOX_S,$BBOX_E,$BBOX_N" --maxzoom=15 --download --force

echo "==> Serving raster tiles on 127.0.0.1:8081 (tileserver-gl)"
docker rm -f cf-tiles >/dev/null 2>&1 || true
docker run -d --name cf-tiles --restart unless-stopped --read-only --tmpfs /tmp \
  -p 127.0.0.1:8081:8080 -v "$TILE_DIR":/data:ro maptiler/tileserver-gl:latest --file /data/region.mbtiles

sleep 5
echo "==> Check: this should print 'image/png'"
curl -s -o /dev/null -w '%{content_type}\n' http://127.0.0.1:8081/styles/basic-preview/12/1171/1566.png || true
cat <<DONE
If the check printed image/png, the map is live at /tiles/. If the path differs on your
tileserver-gl version, open http://127.0.0.1:8081/ (e.g. via an SSH tunnel), find the
raster tile URL for the style, and update TILE_URL in /etc/common-front/env.
DONE
