#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Seed the surveillance-camera map from per-state OpenStreetMap extracts — ban-free, no Overpass.
# Priority metros first (documented ICE/police activity + ALPR density), then the rest of the US.
#
# IMPORTANT: this imports into the store at $DATA_DIR. On the live server the data lives at
# /var/lib/common-front (see /etc/common-front/env), NOT the repo's default ./data. Load it first:
#
#     set -a; . /etc/common-front/env; set +a
#     bash scripts/seed-cameras.sh                 # all states, priority order
#     bash scripts/seed-cameras.sh maryland virginia   # just these
#
# The running server loads cameras at startup, so after a seed restart it to serve new points:
#     systemctl restart common-front
#
# Alternative (zero live-store contention): seed into a staging DATA_DIR, then copy into the live
# store with scripts/migrate-cameras.mjs and restart — see docs/CAMERAS.md.
set -u
: "${DATA_DIR:?Set DATA_DIR first (e.g.  set -a; . /etc/common-front/env; set +a ) so cameras import into the intended store, not the repo default}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
LOG="${SEED_LOG:-/tmp/seed-cameras.log}"
DEFAULT_STATES="minnesota district-of-columbia illinois north-carolina louisiana oregon maryland virginia new-york new-jersey california texas georgia florida arizona massachusetts pennsylvania washington colorado tennessee nevada michigan connecticut indiana ohio new-mexico south-carolina wisconsin missouri arkansas alabama kentucky oklahoma kansas utah nebraska iowa mississippi idaho rhode-island new-hampshire maine delaware west-virginia hawaii montana south-dakota north-dakota vermont wyoming alaska"
STATES="${*:-$DEFAULT_STATES}"
echo "=== seed start $(date -u) -> DATA_DIR=$DATA_DIR ===" | tee -a "$LOG"
for S in $STATES; do
  echo "----- $S $(date -u) -----" | tee -a "$LOG"
  P="$TMP/$S.osm.pbf"
  if curl -fsSL -o "$P" "https://download.geofabrik.de/north-america/us/$S-latest.osm.pbf"; then
    echo "downloaded $S ($(du -h "$P" | cut -f1))" | tee -a "$LOG"
    if osmium tags-filter "$P" n/man_made=surveillance n/highway=speed_camera -o "$TMP/$S-c.osm.pbf" --overwrite >>"$LOG" 2>&1 \
       && osmium export "$TMP/$S-c.osm.pbf" -o "$TMP/$S.geojson" --overwrite >>"$LOG" 2>&1; then
      node "$REPO/server/cli.js" cameras:import "$TMP/$S.geojson" 2>&1 | tee -a "$LOG"
    else echo "osmium failed for $S" | tee -a "$LOG"; fi
  else echo "download failed for $S" | tee -a "$LOG"; fi
  rm -f "$TMP/$S.osm.pbf" "$TMP/$S-c.osm.pbf" "$TMP/$S.geojson"
done
rmdir "$TMP" 2>/dev/null || true
echo "=== seed done $(date -u) ===  Restart the service to serve new points: systemctl restart common-front" | tee -a "$LOG"
