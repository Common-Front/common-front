#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Retire the test second node created by deploy/second-node.sh: stop + disable the service,
# remove its Caddy block, and reload Caddy. Leaves /var/lib/common-front-2 and node2.env in
# place (delete them by hand if you want the data gone). Before running this, mark node2
# `retired` in communities.json and re-sign the registry so clients stop routing to it.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }

DOMAIN=node2.commonfront.app
CADDY=/etc/caddy/Caddyfile

systemctl disable --now common-front-2 2>/dev/null && echo "[retire] stopped common-front-2" || echo "[retire] service already stopped"
rm -f /etc/systemd/system/common-front-2.service && systemctl daemon-reload

# strip the appended Caddy block (from its marker comment through the closing brace of the site)
if grep -q "test node 2 (federation)" "$CADDY"; then
  cp "$CADDY" "$CADDY.bak.$(date +%s)"
  awk '
    /# ===== Common Front test node 2 \(federation\)/ { skip=1 }
    skip && /^'"$DOMAIN"' \{/ { inblock=1 }
    { if (!skip) print }
    skip && inblock && /^}/ { skip=0; inblock=0 }
  ' "$CADDY" > "$CADDY.tmp" && mv "$CADDY.tmp" "$CADDY"
  caddy validate --config "$CADDY" --adapter caddyfile >/dev/null 2>&1 \
    && systemctl reload caddy && echo "[retire] removed Caddy block + reloaded" \
    || { echo "[retire] !! Caddy did not validate after edit — restore from a $CADDY.bak.* backup"; exit 1; }
else
  echo "[retire] no test-node Caddy block found"
fi
echo "[retire] done. (Kept $ENVF-style data: /var/lib/common-front-2, /etc/common-front/node2.env — remove manually if desired.)"
