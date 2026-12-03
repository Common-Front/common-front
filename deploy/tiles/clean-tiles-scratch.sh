#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Purge planetiler build scratch (cf-tiles/data/tmp — the tens of GB of node.db/feature.db)
# WITHOUT ever touching a running build or the finished .mbtiles. Safe to run by hand or
# from cron/launchd. Keeps the output tiles and the reusable downloads (data/sources,
# tile_weights.tsv.gz) so the next build doesn't re-fetch them.
#
#   bash deploy/tiles/clean-tiles-scratch.sh
#
set -euo pipefail
DIR="${TILE_BUILD_DIR:-$PWD/cf-tiles}"
TMP="$DIR/data/tmp"

# 1) Never run while a build is active — process check.
if pgrep -fl 'planetiler\.jar' >/dev/null 2>&1; then
  echo "A planetiler build is running — leaving $TMP alone."; exit 0
fi

if [ ! -d "$TMP" ]; then
  echo "Nothing to purge — $TMP does not exist."; exit 0
fi

# 2) Belt-and-suspenders: if anything under tmp was written in the last 3 minutes,
#    assume a build is mid-flight (process check could miss a just-forked JVM) and skip.
now=$(date +%s)
newest=$(find "$TMP" -type f -exec stat -f %m {} + 2>/dev/null | sort -rn | head -1 || true)
if [ -n "${newest:-}" ] && [ "$((now - newest))" -lt 180 ]; then
  echo "$TMP changed in the last 3 min — a build may be active. Skipping."; exit 0
fi

before=$(du -sh "$TMP" 2>/dev/null | awk '{print $1}')
rm -rf "$TMP"
echo "Purged $TMP (was ${before:-?}). Kept the .mbtiles and reusable downloads (data/sources, tile_weights.tsv.gz)."
