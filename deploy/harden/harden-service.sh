#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Common Front systemd sandbox — applies the sandbox drop-in, restarts the app,
# health-checks it, and ROLLS BACK automatically if it doesn't come back healthy.
# Separate from harden.sh because it restarts the live app.
#
#   sudo bash deploy/harden/harden-service.sh
set -euo pipefail

[ "$(id -u)" = "0" ] || { echo "Run as root."; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT="common-front"
DROPDIR="/etc/systemd/system/${UNIT}.service.d"
DROP="${DROPDIR}/10-sandbox.conf"
HEALTH_URL="${CF_HEALTH_URL:-http://127.0.0.1:8080/api/meta}"

healthy() {
  systemctl is-active --quiet "$UNIT" || return 1
  curl -fsS -o /dev/null --max-time 5 "$HEALTH_URL"
}

echo "==> Installing systemd sandbox drop-in"
install -d "$DROPDIR"
install -m 644 "$HERE/common-front-sandbox.conf" "$DROP"
systemctl daemon-reload
systemctl restart "$UNIT"

echo "==> Health-checking (${HEALTH_URL})"
ok=0
for i in 1 2 3 4 5 6; do
  sleep 2
  if healthy; then ok=1; break; fi
done

if [ "$ok" = "1" ]; then
  echo "App is healthy under the sandbox. Done."
  systemctl --no-pager status "$UNIT" | head -5 || true
else
  echo "!! App did NOT come back healthy — rolling back the sandbox drop-in."
  rm -f "$DROP"
  systemctl daemon-reload
  systemctl restart "$UNIT"
  sleep 3
  if healthy; then echo "Rolled back; app healthy again."; else
    echo "App STILL unhealthy after rollback — check: journalctl -u $UNIT -n 50 --no-pager"; fi
  exit 1
fi
