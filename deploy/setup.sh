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

echo "==> Swap (OOM insurance for memory spikes: traffic surges and the monthly map rebuild)"
# node (MemoryMax=1G) and tileserver (--memory=1g) are capped, but a rebuild uses ~3G and a
# small box has no swap by default. A modest swapfile prevents the OOM killer from taking out
# a load-bearing process under a transient spike. vm.swappiness=10 keeps it RAM-first.
if ! swapon --show | grep -q .; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile 2>/dev/null || true
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
sysctl -w vm.swappiness=10 >/dev/null 2>&1 || true
grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf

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
rsync -a --delete --exclude /data --exclude /.git "$SRC_DIR"/ "$APP_DIR"/ 2>/dev/null || { rm -rf "$APP_DIR"; cp -a "$SRC_DIR" "$APP_DIR"; rm -rf "$APP_DIR/data"; }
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
CONTACT_DONATE=donate@$DOMAIN
CONTACT_VOLUNTEER=volunteer@$DOMAIN
VAPID_SUBJECT=mailto:admin@$DOMAIN
TILE_URL=https://$DOMAIN/tiles/styles/basic-preview/{z}/{x}/{y}.png
SOURCE_URL=https://github.com/Common-Front/common-front

# ---- Your area. Change these for your metro area (see docs/HOST_YOUR_OWN.md). ----
# Bounding box: south,west,north,east in degrees. Reports outside it are refused.
SERVICE_AREA=18.0,-170.0,72.0,-66.0
SERVICE_AREA_NAME=the United States
# States the area touches (ISO codes).
SERVICE_JURISDICTIONS=US-AL,US-AK,US-AZ,US-AR,US-CA,US-CO,US-CT,US-DE,US-DC,US-FL,US-GA,US-HI,US-ID,US-IL,US-IN,US-IA,US-KS,US-KY,US-LA,US-ME,US-MD,US-MA,US-MI,US-MN,US-MS,US-MO,US-MT,US-NE,US-NV,US-NH,US-NJ,US-NM,US-NY,US-NC,US-ND,US-OH,US-OK,US-OR,US-PA,US-RI,US-SC,US-SD,US-TN,US-TX,US-UT,US-VT,US-VA,US-WA,US-WV,US-WI,US-WY
# OpenStreetMap extracts for the metro basemap (Geofabrik paths), smallest that cover the area.
# NOTE: for nationwide coverage use deploy/tiles/build-us-tiles.sh + install-us-tiles.sh instead
# (prebuilt cf-tiles/us-region.mbtiles, maxzoom 12) — that path ignores TILE_REGIONS.
TILE_REGIONS="north-america/us/district-of-columbia north-america/us/maryland north-america/us/virginia north-america/us/west-virginia north-america/us/pennsylvania"
# A guide to recording laws where you are. The default covers the US.
RECORDING_GUIDE_URL=https://www.rcfp.org/reporters-recording-guide/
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
case "${1:-}" in
  ""|list-reviewers|transparency-report|backup) exec sudo -E -u commonfront node server/cli.js "$@" ;;
esac
sudo -E -u commonfront node server/cli.js "$@"
# The running app keeps its data in memory, so restart it to pick up the change.
if systemctl is-active --quiet common-front; then
  systemctl restart common-front
  echo "Restarted the app so the change takes effect. Reviewers on duty need to press Go on duty again."
fi
CF
chmod 0750 /usr/local/bin/cf

echo "==> systemd service"
install -m 0644 "$APP_DIR/deploy/common-front.service" /etc/systemd/system/common-front.service
systemctl daemon-reload
# `enable` sets boot-start; `restart` always loads the freshly-copied code (and starts it if
# stopped) — `enable --now` alone would NOT restart an already-running service, so a re-deploy
# would silently keep serving the old process.
systemctl enable common-front
systemctl restart common-front

echo "==> Caddy config"
# Validate before installing: a Caddyfile that doesn't parse would stop Caddy on restart and take
# the whole site down. If it fails, keep the running config and say so.
if CF_DOMAIN="$DOMAIN" caddy validate --config "$APP_DIR/deploy/Caddyfile" --adapter caddyfile >/tmp/cf-caddy-validate.log 2>&1; then
  install -m 0644 "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
  mkdir -p /etc/systemd/system/caddy.service.d
  printf '[Service]\nEnvironment=CF_DOMAIN=%s\n' "$DOMAIN" > /etc/systemd/system/caddy.service.d/domain.conf
  systemctl daemon-reload
  systemctl restart caddy
else
  echo "!! The new Caddyfile did not validate. The current one is still running, unchanged."
  echo "!! Details:"; tail -n 20 /tmp/cf-caddy-validate.log
fi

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
