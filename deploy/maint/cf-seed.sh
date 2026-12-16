#!/usr/bin/env bash
# Common Front monthly nationwide camera re-seed (OpenStreetMap extracts).
# Runs as ROOT: the seed stops/starts common-front, writes the live store, and
# downloads large per-state extracts from Geofabrik. It can run for a few hours.
# Install to /usr/local/sbin/cf-seed.sh (chmod 755, owned root).
set -uo pipefail
APP_DIR="${CF_APP_DIR:-/opt/common-front}"
MAINT_DIR="${CF_MAINT_DIR:-/var/lib/common-front/maint}"
LIVE_DATA_DIR="${CF_LIVE_DATA_DIR:-/var/lib/common-front}"
mkdir -p "$MAINT_DIR" 2>/dev/null || true
cd "$APP_DIR" || { logger -t cf-seed "cannot cd $APP_DIR"; echo "FAIL $(date -Is) cannot cd $APP_DIR" >"$MAINT_DIR/seed.status"; exit 1; }
start="$(date -Is)"
echo "START $start" >"$MAINT_DIR/seed.status"
if LIVE_DATA_DIR="$LIVE_DATA_DIR" SEED_LOG="$MAINT_DIR/seed.log" bash "$APP_DIR/scripts/seed-cameras.sh" >>"$MAINT_DIR/seed.log" 2>&1; then
  logger -t cf-seed "ok (started $start)"
  echo "OK $(date -Is) started=$start" >"$MAINT_DIR/seed.status"; exit 0
else
  rc=$?
  logger -t cf-seed "FAIL rc=$rc (started $start)"
  echo "FAIL $(date -Is) rc=$rc started=$start — see $MAINT_DIR/seed.log" >"$MAINT_DIR/seed.status"; exit "$rc"
fi
