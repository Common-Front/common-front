#!/usr/bin/env bash
# Common Front retention-sweep backstop. The app already sweeps on a 60-minute
# internal interval; this is insurance in case that scheduler ever stalls.
# Install to /usr/local/sbin/cf-sweep.sh (chmod 755, owned root).
set -uo pipefail
APP_DIR="${CF_APP_DIR:-/opt/common-front}"
MAINT_DIR="${CF_MAINT_DIR:-/var/lib/common-front/maint}"
NODE="${CF_NODE:-/usr/bin/node}"
mkdir -p "$MAINT_DIR" 2>/dev/null || true
cd "$APP_DIR" || { logger -t cf-sweep "cannot cd $APP_DIR"; echo "FAIL $(date -Is) cannot cd $APP_DIR" >"$MAINT_DIR/sweep.status"; exit 1; }
out="$("$NODE" server/cli.js sweep 2>&1)"; rc=$?
if [ $rc -eq 0 ]; then
  logger -t cf-sweep "ok: $out"
  echo "OK $(date -Is) $out" >"$MAINT_DIR/sweep.status"; exit 0
fi
logger -t cf-sweep "FAILED (rc=$rc): $out"
echo "FAIL $(date -Is) rc=$rc $out" >"$MAINT_DIR/sweep.status"; exit 1
