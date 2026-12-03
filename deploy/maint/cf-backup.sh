#!/usr/bin/env bash
# Common Front daily backup. Runs the app's built-in point-in-time backup
# (self-pruning per BACKUP_RETENTION_DAYS) as the app user, records status.
# Install to /usr/local/sbin/cf-backup.sh (chmod 700, owned root).
set -uo pipefail
APP_DIR="${CF_APP_DIR:-/opt/common-front}"
MAINT_DIR="${CF_MAINT_DIR:-/var/lib/common-front/maint}"
NODE="${CF_NODE:-/usr/bin/node}"
mkdir -p "$MAINT_DIR" 2>/dev/null || true
cd "$APP_DIR" || { logger -t cf-backup "cannot cd $APP_DIR"; echo "FAIL $(date -Is) cannot cd $APP_DIR" >"$MAINT_DIR/backup.status"; exit 1; }
out="$("$NODE" server/cli.js backup 2>&1)"; rc=$?
if [ $rc -eq 0 ]; then
  logger -t cf-backup "ok: $out"
  echo "OK $(date -Is) $out" >"$MAINT_DIR/backup.status"; exit 0
fi
logger -t cf-backup "FAILED (rc=$rc): $out"
echo "FAIL $(date -Is) rc=$rc $out" >"$MAINT_DIR/backup.status"; exit 1
