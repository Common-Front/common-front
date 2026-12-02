#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Stand up a TEST second Common Front node on THIS VPS to exercise federation end to end.
# It runs the SAME code (/opt/common-front) as a second systemd service on :8082, behind
# node2.commonfront.app, with its own data dir, its own keys, and a TEST service area
# (a western-border box that does not overlap the live node's coverage much).
#
#   sudo bash deploy/second-node.sh      # safe to re-run; it self-heals the Caddy block
#
# Prerequisite: a DNS A record  node2.commonfront.app -> this VPS IP  (so Caddy can get a cert).
# Retire it later with deploy/retire-second-node.sh. NEVER route real reporters here.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }

DOMAIN=node2.commonfront.app
PORT=8082
DATA=/var/lib/common-front-2
ENVF=/etc/common-front/node2.env
UNIT=/etc/systemd/system/common-front-2.service
CADDY=/etc/caddy/Caddyfile

# 1) data dir + env (generate a stable master key ONCE)
mkdir -p /etc/common-front "$DATA"
chown commonfront:commonfront "$DATA"
if [[ ! -f "$ENVF" ]]; then
  KEY=$(openssl rand -hex 32)
  cat > "$ENVF" <<EOF
PORT=$PORT
DATA_DIR=$DATA
PUBLIC_ORIGIN=https://$DOMAIN
SERVICE_AREA=38.40,-80.25,39.80,-78.25
SERVICE_AREA_NAME=Test Node 2 (western border — not for real reports)
SERVICE_JURISDICTIONS=US-WV,US-VA
MASTER_KEY_HEX=$KEY
TILE_URL=https://commonfront.app/tiles/styles/basic-preview/{z}/{x}/{y}.png
CONTACT_ADMIN=admin@commonfront.app
EOF
  chmod 600 "$ENVF"
  echo "[node2] wrote $ENVF (new master key generated)"
else
  echo "[node2] $ENVF already exists — keeping it (and its master key)"
fi

# 2) systemd unit: copy the live unit, swap name / env file / writable data dir
cp /etc/systemd/system/common-front.service "$UNIT"
sed -i \
  -e 's#^Description=.*#Description=Common Front (test node 2)#' \
  -e "s#^EnvironmentFile=.*#EnvironmentFile=$ENVF#" \
  -e "s#^ReadWritePaths=.*#ReadWritePaths=$DATA#" \
  "$UNIT"
systemctl daemon-reload
echo "[node2] installed $UNIT"

# 3) Caddy site block: strip any previous test-node block, write a fresh one, VALIDATE before reload
cp "$CADDY" "$CADDY.bak.$(date +%s)"
awk -v d="$DOMAIN" '
  $0 ~ "# ===== Common Front test node 2" {s=1}
  s && $0 ~ "^"d" \\{" {b=1}
  { if(!s) print }
  s && b && /^}/ {s=0; b=0}
' "$CADDY" > "$CADDY.tmp" && mv "$CADDY.tmp" "$CADDY"
cat >> "$CADDY" <<EOF

# ===== Common Front test node 2 (federation) — delete this block to retire =====
$DOMAIN {
  encode zstd gzip
  handle /api/alerts/stream {
    reverse_proxy 127.0.0.1:$PORT {
      flush_interval -1
      transport http {
        read_timeout 0
      }
    }
  }
  handle {
    reverse_proxy 127.0.0.1:$PORT {
      header_up X-Forwarded-For {remote_host}
    }
  }
  request_body {
    max_size 30MB
  }
}
EOF
echo "[node2] wrote Caddy block for $DOMAIN"
if caddy validate --config "$CADDY" --adapter caddyfile >/dev/null 2>&1; then
  systemctl reload caddy && echo "[node2] caddy validated + reloaded"
else
  echo "[node2] !! caddy config did NOT validate — running config is UNTOUCHED. Error:"
  caddy validate --config "$CADDY" --adapter caddyfile 2>&1 | tail -6
  echo "[node2] (restore with the newest $CADDY.bak.* if needed)"
  exit 1
fi

# 4) start the service
systemctl enable --now common-front-2
sleep 2
systemctl is-active common-front-2 >/dev/null && echo "[node2] service is active on 127.0.0.1:$PORT" \
  || { echo "[node2] service failed — run: journalctl -u common-front-2 -n 50"; exit 1; }

# 5) report node2's record key (needed for the registry). Works once DNS + TLS are ready.
echo
echo "[node2] local check: $(curl -s http://127.0.0.1:$PORT/api/meta | head -c 80)..."
echo -n "[node2] record key (public, for the registry): "
curl -s "https://$DOMAIN/api/record/key" 2>/dev/null | sed -n 's/.*"current":"\([^"]*\)".*/\1/p' \
  || echo "(TLS not ready yet — re-run: curl -s https://$DOMAIN/api/record/key)"
echo
echo "[node2] done. Next: add node2 to communities.json, re-sign the registry, redeploy."
