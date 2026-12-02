#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Upload a prebuilt mbtiles (from build-us-tiles.sh) to the VPS and swap it in as the live
# basemap, keeping the previous file as a .bak for instant rollback. Run on the build machine.
#
#   bash deploy/tiles/install-us-tiles.sh ./cf-tiles/us-region.mbtiles
#
# Env: SSH_KEY (default ~/Downloads/cf_commonfront), HOST (default root@80.78.26.229)
set -euo pipefail

MBT="${1:?usage: install-us-tiles.sh <path-to-us-region.mbtiles>}"
[[ -f "$MBT" ]] || { echo "No such file: $MBT"; exit 1; }
KEY="${SSH_KEY:-$HOME/Downloads/cf_commonfront}"
HOST="${HOST:-root@80.78.26.229}"
T=/var/lib/common-front-tiles

echo "==> Checking the server has room ($(du -h "$MBT" | cut -f1) to upload)"
ssh -i "$KEY" "$HOST" "df -h $T | tail -1"

echo "==> Uploading (this can take a while on a home connection)"
scp -i "$KEY" "$MBT" "$HOST:$T/region.mbtiles.new"

echo "==> Swapping in the new basemap + restarting the tile container"
ssh -i "$KEY" "$HOST" "
  set -e
  [ -f $T/region.mbtiles ] && mv -f $T/region.mbtiles $T/region.mbtiles.bak
  mv -f $T/region.mbtiles.new $T/region.mbtiles
  docker restart cf-tiles
  sleep 4
  code=\$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8081/styles/basic-preview/style.json)
  echo \"tileserver style check: HTTP \$code\"
  [ \"\$code\" = 200 ] || { echo 'tileserver did not come back healthy — rolling back'; mv -f $T/region.mbtiles.bak $T/region.mbtiles && docker restart cf-tiles; exit 1; }
"
echo "==> Done. The basemap now covers the US."
echo "    Rollback anytime:  ssh -i $KEY $HOST 'mv -f $T/region.mbtiles.bak $T/region.mbtiles && docker restart cf-tiles'"
