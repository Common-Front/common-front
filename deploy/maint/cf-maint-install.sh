#!/usr/bin/env bash
# Common Front maintenance installer. Run as root on the server:
#   bash /root/common-front/deploy/maint/cf-maint-install.sh
# Idempotent. Installs daily backup, integrity check, sweep backstop, a monthly
# nationwide camera re-seed, and security-only unattended upgrades. Surfaces failures via the existing health
# check (no email). Re-run after a git pull to update the scripts.
set -euo pipefail
[ "$(id -u)" = "0" ] || { echo "run as root" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
MAINT_DIR="/var/lib/common-front/maint"

echo "[maint] scripts -> /usr/local/sbin"
for s in cf-backup.sh cf-sweep.sh cf-integrity.sh cf-scan.sh cf-seed.sh; do
  install -o root -g root -m 755 "$HERE/$s" "/usr/local/sbin/$s"
done

echo "[maint] units -> /etc/systemd/system"
for u in cf-backup.service cf-backup.timer cf-sweep.service cf-sweep.timer cf-integrity.service cf-integrity.timer cf-scan.service cf-scan.timer cf-seed.service cf-seed.timer; do
  install -o root -g root -m 644 "$HERE/$u" "/etc/systemd/system/$u"
done

echo "[maint] status dir -> $MAINT_DIR (owned by app user)"
mkdir -p "$MAINT_DIR"
chown -R commonfront:commonfront /var/lib/common-front/maint 2>/dev/null || true

echo "[maint] unattended-upgrades (security only, no auto-reboot)"
if command -v apt-get >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get update -qq || true
  DEBIAN_FRONTEND=noninteractive apt-get install -y unattended-upgrades >/dev/null
  install -o root -g root -m 644 "$HERE/20auto-upgrades" /etc/apt/apt.conf.d/20auto-upgrades
  install -o root -g root -m 644 "$HERE/52cf-unattended-upgrades" /etc/apt/apt.conf.d/52cf-unattended-upgrades
  systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
  echo "[maint] dry-run check:"; unattended-upgrade --dry-run -d 2>&1 | tail -3 || true
else
  echo "[maint] WARNING: no apt-get; skipping unattended-upgrades (configure your distro's equivalent)."
fi

echo "[maint] enabling timers"
systemctl daemon-reload
systemctl enable --now cf-backup.timer cf-sweep.timer cf-integrity.timer cf-scan.timer cf-seed.timer

# NB: cf-seed is NOT run here — a full nationwide seed takes a few hours. It
# fires monthly (cf-seed.timer), or kick off the first one by hand when ready:
#   systemctl start cf-seed.service   # runs in the background; watch /var/lib/common-front/maint/seed.log
echo "[maint] running each once now (backup, sweep, integrity; NOT seed):"
for svc in cf-backup cf-sweep cf-integrity cf-scan; do
  systemctl start "$svc.service" || { echo "[maint] $svc failed; last log:"; systemctl status "$svc.service" --no-pager -l 2>/dev/null | tail -6; journalctl -u "$svc.service" --no-pager -n 4 2>/dev/null | tail -4; }
done
sleep 2
echo "[maint] status files:"; for f in backup sweep integrity scan seed; do printf '  %-10s %s\n' "$f" "$(cat "$MAINT_DIR/$f.status" 2>/dev/null || echo '(none yet)')"; done
echo "[maint] timers:"; systemctl list-timers 'cf-*' --no-pager | sed 's/^/  /' || true
echo "[maint] done. Integrity failures/staleness now show up in the health check too."
