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

# Stamp the service-worker cache version with this commit so every deploy invalidates
# the old precache for all clients. (ETag + no-cache headers keep assets fresh online;
# this guarantees a clean app shell on the next launch, even for a client that was
# holding a stale precache.) Only the live copy is stamped; the committed sw.js is untouched.
sed -i "s/const VERSION = '[^']*'/const VERSION = 'cf-$after'/" "$APP_DIR/public/sw.js"
sed -i "s/const VERSION = '[^']*'/const VERSION = 'cf-console-$after'/" "$APP_DIR/public/console/sw.js"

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

# Apply the Caddyfile if it changed. deploy.sh otherwise never touches Caddy, so a Caddyfile
# change (e.g. the audit H1 /tiles/ lockdown) would ship to APP_DIR but never reach the running
# proxy. Validate first and keep the running config on any failure, so a bad Caddyfile can't take
# the site down; only reload when it actually changed.
if ! cmp -s "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile; then
  CF_DOMAIN=$(sed -n 's/^Environment=CF_DOMAIN=//p' /etc/systemd/system/caddy.service.d/domain.conf 2>/dev/null)
  if [ -z "$CF_DOMAIN" ]; then
    echo "[deploy] WARN: Caddyfile changed but CF_DOMAIN is unknown; not reloading Caddy. Re-run setup.sh."
  elif CF_DOMAIN="$CF_DOMAIN" caddy validate --config "$APP_DIR/deploy/Caddyfile" --adapter caddyfile >/tmp/cf-caddy-validate.log 2>&1; then
    install -m 0644 "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
    systemctl reload caddy
    echo "[deploy] Caddyfile changed -> validated, installed, reloaded caddy"
  else
    echo "[deploy] ERROR: new Caddyfile did not validate; kept the running config. Details:"
    tail -n 20 /tmp/cf-caddy-validate.log
  fi
fi

echo "[deploy] live version: $(grep -oE "cf-[0-9A-Za-z]+" "$APP_DIR/public/sw.js" | head -1)"
echo "[deploy] done"
