#!/usr/bin/env bash
# Deploy the latest committed code to the running Common Front server.
#
# Pulls the git checkout, syncs it into the live app directory (the data dir and
# .git are never touched), restarts the service, and prints the live version so
# you can confirm the new code is actually serving. Safe to run repeatedly.
#
# Run it on the server:
#   bash /root/common-front/deploy/deploy.sh
# Or from your machine:
#   ssh -i ~/Downloads/cf_commonfront root@<host> 'bash /root/common-front/deploy/deploy.sh'
set -euo pipefail

SRC_DIR=/root/common-front     # git checkout (where commits are pulled)
APP_DIR=/opt/common-front      # live app (systemd WorkingDirectory)
SERVICE=common-front           # systemd unit
# Data lives in /var/lib/common-front and config in /etc/common-front/env,
# both outside APP_DIR, so syncing APP_DIR can never disturb them.

echo "[deploy] pulling latest in $SRC_DIR"
before=$(git -C "$SRC_DIR" rev-parse --short HEAD)
git -C "$SRC_DIR" pull --ff-only
after=$(git -C "$SRC_DIR" rev-parse --short HEAD)
echo "[deploy] $before -> $after"

echo "[deploy] syncing code into $APP_DIR (data and .git preserved)"
rsync -a --delete --exclude /data --exclude /.git "$SRC_DIR"/ "$APP_DIR"/

echo "[deploy] restarting $SERVICE"
systemctl restart "$SERVICE"
sleep 1

if systemctl is-active --quiet "$SERVICE"; then
  echo "[deploy] $SERVICE is active"
else
  echo "[deploy] ERROR: $SERVICE did not come back up:"
  systemctl status "$SERVICE" --no-pager -l | tail -n 20
  exit 1
fi

echo "[deploy] live version: $(grep -o 'cf-v[0-9]*' "$APP_DIR/public/sw.js" | head -1)"
echo "[deploy] done"
