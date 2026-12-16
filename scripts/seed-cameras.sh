#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Seed the surveillance-camera map from per-state OpenStreetMap extracts — ban-free, no Overpass.
# Priority metros first (documented ICE/police activity + ALPR density), then the rest of the US.
#
# RECOMMENDED (seed into private staging, then auto-publish into the live store and restart):
#
#     sudo LIVE_DATA_DIR=/var/lib/common-front bash scripts/seed-cameras.sh
#     sudo LIVE_DATA_DIR=/var/lib/common-front bash scripts/seed-cameras.sh maryland virginia
#
# With LIVE_DATA_DIR set we seed into a throwaway staging store (no contention with the running
# server), then back up the live store, stop the service, publish new points (idempotent, dedup by
# OSM id / coordinate, insert-only), restore ownership, and start the service — so there is no
# manual migration step to forget. SERVICE (default: common-front) names the systemd unit.
#
# LEGACY (seed directly into one store; you restart yourself):
#
#     set -a; . /etc/common-front/env; set +a      # sets DATA_DIR=/var/lib/common-front
#     bash scripts/seed-cameras.sh
#     systemctl restart common-front
#
set -u
LIVE_DATA_DIR="${LIVE_DATA_DIR:-}"
SERVICE="${SERVICE:-common-front}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
LOG="${SEED_LOG:-/tmp/seed-cameras.log}"

if [ -n "$LIVE_DATA_DIR" ]; then
  STAGE_DIR="$TMP/stage"; mkdir -p "$STAGE_DIR"
  export DATA_DIR="$STAGE_DIR"
  echo "Seeding into staging $DATA_DIR; will publish into live $LIVE_DATA_DIR and restart $SERVICE." | tee -a "$LOG"
else
  : "${DATA_DIR:?Set LIVE_DATA_DIR=/var/lib/common-front (recommended, auto-publishes) or DATA_DIR to seed one store directly}"
  echo "Seeding directly into DATA_DIR=$DATA_DIR (set LIVE_DATA_DIR instead to auto-publish + restart)." | tee -a "$LOG"
fi

DEFAULT_STATES="minnesota district-of-columbia illinois north-carolina louisiana oregon maryland virginia new-york new-jersey california texas georgia florida arizona massachusetts pennsylvania washington colorado tennessee nevada michigan connecticut indiana ohio new-mexico south-carolina wisconsin missouri arkansas alabama kentucky oklahoma kansas utah nebraska iowa mississippi idaho rhode-island new-hampshire maine delaware west-virginia hawaii montana south-dakota north-dakota vermont wyoming alaska"
STATES="${*:-$DEFAULT_STATES}"
SEED_MANIFEST_OUT="$TMP/seed-manifest.ndjson"; : > "$SEED_MANIFEST_OUT"; export SEED_MANIFEST_OUT
echo "=== seed start $(date -u) -> DATA_DIR=$DATA_DIR ===" | tee -a "$LOG"
for S in $STATES; do
  echo "----- $S $(date -u) -----" | tee -a "$LOG"
  export SEED_STATE="$S"
  P="$TMP/$S.osm.pbf"
  if curl -fsSL -o "$P" "https://download.geofabrik.de/north-america/us/$S-latest.osm.pbf"; then
    echo "downloaded $S ($(du -h "$P" | cut -f1))" | tee -a "$LOG"
    # --add-unique-id=type_id stamps each feature with its OSM id (e.g. "n123"), which the importer
    # stores as osmId. Without it osmium emits no id and every point imports unlinked to OSM.
    if osmium tags-filter "$P" n/man_made=surveillance n/highway=speed_camera -o "$TMP/$S-c.osm.pbf" --overwrite >>"$LOG" 2>&1 \
       && osmium export "$TMP/$S-c.osm.pbf" --add-unique-id=type_id -o "$TMP/$S.geojson" --overwrite >>"$LOG" 2>&1; then
      node "$REPO/server/cli.js" cameras:import "$TMP/$S.geojson" 2>&1 | tee -a "$LOG"
      [ "${PIPESTATUS[0]}" -eq 0 ] || printf '{"state":"%s","status":"import-failed","at":"%s"}\n' "$S" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$SEED_MANIFEST_OUT"
    else echo "osmium failed for $S" | tee -a "$LOG"; printf '{"state":"%s","status":"filter-failed","at":"%s"}\n' "$S" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$SEED_MANIFEST_OUT"; fi
  else echo "download failed for $S" | tee -a "$LOG"; printf '{"state":"%s","status":"download-failed","at":"%s"}\n' "$S" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$SEED_MANIFEST_OUT"; fi
  rm -f "$TMP/$S.osm.pbf" "$TMP/$S-c.osm.pbf" "$TMP/$S.geojson"
done
echo "=== seed done $(date -u) ===" | tee -a "$LOG"

if [ -n "$LIVE_DATA_DIR" ]; then
  LIVE_DB="$LIVE_DATA_DIR/common-front.sqlite"
  echo "=== publishing staging -> live ($LIVE_DB) ===" | tee -a "$LOG"
  OWNER="$(stat -c '%U:%G' "$LIVE_DB" 2>/dev/null || echo '')"
  [ -f "$LIVE_DB" ] && cp -a "$LIVE_DB" "$LIVE_DB.pre-seed-$(date +%Y%m%d-%H%M%S).bak" && echo "backup: $LIVE_DB.pre-seed-*.bak" | tee -a "$LOG"
  STOPPED=""
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$SERVICE"; then
    systemctl stop "$SERVICE" && STOPPED=1 && echo "stopped $SERVICE for a clean copy" | tee -a "$LOG"
  fi
  SRC="$STAGE_DIR/common-front.sqlite" DATA_DIR="$LIVE_DATA_DIR" node "$REPO/scripts/migrate-cameras.mjs" 2>&1 | tee -a "$LOG"
  DATA_DIR="$LIVE_DATA_DIR" node "$REPO/scripts/write-seed-manifest.mjs" "$SEED_MANIFEST_OUT" 2>&1 | tee -a "$LOG"
  [ -n "$OWNER" ] && chown "$OWNER" "$LIVE_DB" "$LIVE_DB"-wal "$LIVE_DB"-shm 2>/dev/null || true
  [ -n "$STOPPED" ] && systemctl start "$SERVICE" && echo "started $SERVICE" | tee -a "$LOG"
  echo "=== live store updated. ===" | tee -a "$LOG"
else
  node "$REPO/scripts/write-seed-manifest.mjs" "$SEED_MANIFEST_OUT" 2>&1 | tee -a "$LOG"
  echo "Restart the service to serve new points:  systemctl restart $SERVICE" | tee -a "$LOG"
fi
rm -rf "$TMP" 2>/dev/null || true
