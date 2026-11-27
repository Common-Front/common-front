#!/usr/bin/env bash
# Common Front — one-time server setup for Ubuntu 24.04 LTS (recommended) or Debian 13.
# Run as root on a fresh server:   sudo bash deploy/setup.sh commonfront.app
# Re-running is safe; it won't overwrite your secrets.
set -euo pipefail

DOMAIN="${1:-commonfront.app}"
APP_DIR=/opt/common-front
DATA_DIR=/var/lib/common-front
ENV_FILE=/etc/common-front/env
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }
echo "==> Setting up Common Front for $DOMAIN"

echo "==> System packages"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates gnupg ffmpeg ufw unattended-upgrades \
  debian-keyring debian-archive-keyring apt-transport-https osmium-tool docker.io rsync openssl
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> Node.js 22 LTS"
if ! node -v 2>/dev/null | grep -qE '^v(22\.(1[3-9]|[2-9][0-9])|2[4-9]|[3-9][0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> Caddy (automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "==> Service account and directories"
id commonfront >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin commonfront
install -d -m 0755 -o root -g root "$APP_DIR"
install -d -m 0700 -o commonfront -g commonfront "$DATA_DIR"
install -d -m 0750 -o root -g commonfront /etc/common-front

echo "==> Application code (owned by root, read-only to the app)"
rsync -a --delete --exclude data --exclude .git "$SRC_DIR"/ "$APP_DIR"/ 2>/dev/null || { rm -rf "$APP_DIR"; cp -a "$SRC_DIR" "$APP_DIR"; rm -rf "$APP_DIR/data"; }
chown -R root:root "$APP_DIR"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "==> Generating secrets in $ENV_FILE"
  KEY=$(openssl rand -hex 32)
  cat > "$ENV_FILE" <<ENV
NODE_ENV=production
PORT=8080
DATA_DIR=$DATA_DIR
PUBLIC_ORIGIN=https://$DOMAIN
TRUST_PROXY=1
MASTER_KEY_HEX=$KEY
CONTACT_ADMIN=admin@$DOMAIN
CONTACT_LEGAL=legal@$DOMAIN
CONTACT_PRESS=pr@$DOMAIN
VAPID_SUBJECT=mailto:admin@$DOMAIN
TILE_URL=https://$DOMAIN/tiles/styles/basic-preview/{z}/{x}/{y}.png
SOURCE_URL=https://github.com/Common-Front/common-front
ENV
  chown root:commonfront "$ENV_FILE"; chmod 0640 "$ENV_FILE"
  echo
  echo "!!  MASTER KEY (copy it somewhere safe and OFF this server, e.g. a password manager):"
  echo "!!  $KEY"
  echo "!!  Without it, stored evidence can't be read. If this server is seized with the key on it,"
  echo "!!  evidence inside the 14-day window can be read. See docs/DEPLOY.md for keeping it off-disk."
  echo
fi

echo "==> 'cf' admin command (runs the operator CLI as the service user with its settings)"
cat > /usr/local/bin/cf <<'CF'
#!/usr/bin/env bash
# Usage: sudo cf add-reviewer <name> admin | enroll-totp <name> | sweep | backup | transparency-report | ...
set -euo pipefail
set -a; . /etc/common-front/env; set +a
cd /opt/common-front
exec sudo -E -u commonfront node server/cli.js "$@"
CF
chmod 0750 /usr/local/bin/cf

echo "==> systemd service"
install -m 0644 "$APP_DIR/deploy/common-front.service" /etc/systemd/system/common-front.service
systemctl daemon-reload
systemctl enable --now common-front

echo "==> Caddy config"
install -m 0644 "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironment=CF_DOMAIN=%s\n' "$DOMAIN" > /etc/systemd/system/caddy.service.d/domain.conf
systemctl daemon-reload
systemctl restart caddy

echo "==> Firewall"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo "==> Journald: keep logs briefly"
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nMaxRetentionSec=7day\nSystemMaxUse=200M\n' > /etc/systemd/journald.conf.d/common-front.conf
systemctl restart systemd-journald

cat <<DONE

Done. Next steps:
  1. Point DNS for $DOMAIN (and www) to this server's IP; HTTPS starts automatically.
  2. Build the map:            sudo bash $APP_DIR/deploy/tiles/build-tiles.sh
  3. Create reviewers:         sudo cf add-reviewer <name> admin     (then: sudo cf enroll-totp <name>)
                               Two admins minimum; others as 'reviewer'.
  4. Set SOURCE_URL in $ENV_FILE to the public GitHub repo, then: systemctl restart common-front
  5. Visit https://$DOMAIN
DONE
