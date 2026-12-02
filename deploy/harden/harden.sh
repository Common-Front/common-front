#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Common Front host hardening — Phase 1, the NON-lock-out steps:
#   updates, firewall, rate cap, fail2ban (SSH journal), journald caps, AIDE.
# SSH login lockdown is intentionally NOT here — run deploy/harden/harden-ssh.sh
# for that, separately and carefully.
#
# Run as root on the VPS, from the repo:  bash deploy/harden/harden.sh
# Idempotent: safe to re-run. Review each file in this directory first.
set -euo pipefail

[ "$(id -u)" = "0" ] || { echo "Run as root."; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
say() { printf '\n==> %s\n' "$*"; }

say "1.1 Automatic security updates"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y unattended-upgrades >/dev/null
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
echo "unattended-upgrades enabled (auto-reboot left OFF; set it in 50unattended-upgrades if wanted)."

say "1.3/1.4 Firewall (default-deny) + SSH rate limit"
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -qi "Status: active"; then
  echo "UFW is active — extending it (NOT replacing it with nftables)."
  ufw default deny incoming
  ufw default allow outgoing
  ufw limit 22/tcp                         # SSH, with brute-force rate limiting
  ufw delete allow 22/tcp     >/dev/null 2>&1 || true   # drop a plain duplicate if present
  ufw delete allow OpenSSH    >/dev/null 2>&1 || true   # drop the unlimited profile rule
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp                        # HTTP/3 (QUIC); harmless, enables it
  ufw --force reload
  ufw status verbose | sed -n '1,24p'
  echo "UFW configured: default-deny in, SSH rate-limited, 80/443 (tcp+udp) allowed."
else
  echo "UFW not active — applying the nftables ruleset instead (non-UFW hosts)."
  if nft -c -f "$HERE/nftables.conf"; then
    cp "$HERE/nftables.conf" /etc/nftables.conf
    systemctl enable --now nftables
    nft list ruleset | grep -q 'hook input' && echo "nftables active."
  else
    echo "!! nftables.conf failed validation — NOT applied. Fix and re-run."; exit 1
  fi
fi
echo "Reminder: confirm the tile container is 127.0.0.1-bound ->  docker ps"

say "1.5 fail2ban (SSH, journal backend — no durable IP log)"
DEBIAN_FRONTEND=noninteractive apt-get install -y fail2ban >/dev/null
install -m 644 "$HERE/fail2ban-sshd.local" /etc/fail2ban/jail.d/sshd.local
systemctl enable --now fail2ban
systemctl reload fail2ban 2>/dev/null || true
echo "fail2ban sshd jail active."

say "1.6 journald retention cap"
install -d /etc/systemd/journald.conf.d
install -m 644 "$HERE/journald-hardening.conf" /etc/systemd/journald.conf.d/10-hardening.conf
systemctl restart systemd-journald
echo "journald capped (50M / 2 days)."

say "1.8 AIDE file-integrity monitoring"
DEBIAN_FRONTEND=noninteractive apt-get install -y aide aide-common >/dev/null
install -d /etc/aide/aide.conf.d
cat > /etc/aide/aide.conf.d/99-common-front.conf <<'EOF'
# Common Front app paths (system binaries/ssh are covered by the Ubuntu defaults)
/opt/common-front R
/etc/caddy R
!/var/lib/common-front
EOF
install -m 700 "$HERE/aide-check.sh" /usr/local/sbin/cf-aide-check.sh
install -m 644 "$HERE/cf-aide-check.service" /etc/systemd/system/cf-aide-check.service
install -m 644 "$HERE/cf-aide-check.timer"   /etc/systemd/system/cf-aide-check.timer
if [ ! -f /var/lib/aide/aide.db ]; then
  echo "Building initial AIDE database (this can take a few minutes)..."
  aideinit -y -f >/dev/null 2>&1 || aideinit >/dev/null 2>&1 || true
  [ -f /var/lib/aide/aide.db.new ] && mv /var/lib/aide/aide.db.new /var/lib/aide/aide.db
fi
systemctl daemon-reload
systemctl enable --now cf-aide-check.timer
echo "AIDE baseline + daily check timer installed."

say "1.9 Kernel/network sysctl hardening"
install -m 644 "$HERE/sysctl-hardening.conf" /etc/sysctl.d/99-common-front.conf
sysctl --system >/dev/null && echo "sysctl applied."

say "1.10 Secrets file permissions"
if [ -f /etc/common-front/env ]; then
  chown root:root /etc/common-front/env
  chmod 600 /etc/common-front/env
  echo "/etc/common-front/env -> root:root 600"
else
  echo "note: /etc/common-front/env not found (skipped)."
fi

say "1.11 Health-check timer (app / HTTPS / cert / disk)"
install -m 700 "$HERE/health-check.sh" /usr/local/sbin/cf-health-check.sh
install -m 644 "$HERE/cf-health.service" /etc/systemd/system/cf-health.service
install -m 644 "$HERE/cf-health.timer"   /etc/systemd/system/cf-health.timer
systemctl daemon-reload
systemctl enable --now cf-health.timer
echo "health-check timer installed (every 15 min)."

say "1.12 Caddy security headers (check only — not auto-edited)"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
if [ -f "$CADDYFILE" ]; then
  if grep -q "Strict-Transport-Security" "$CADDYFILE"; then
    echo "HSTS present in Caddyfile."
  else
    echo "!! HSTS not found in $CADDYFILE — merge deploy/harden/caddy-security-headers.snippet"
    echo "   by hand, then: caddy validate --config $CADDYFILE && systemctl reload caddy"
  fi
else
  echo "note: $CADDYFILE not found (skipped)."
fi

say "Phase 1 (non-SSH) done."
echo "Next, separately and carefully:"
echo "  * sudo bash deploy/harden/harden-service.sh   (systemd sandbox; auto-rollback)"
echo "  * sudo bash deploy/harden/harden-ssh.sh        (SSH lockdown; guarded)"
echo "  * merge caddy-security-headers.snippet into the Caddyfile if HSTS was missing"
echo "  * harden the tile container (README: --read-only --cap-drop=ALL, 127.0.0.1-bound)"
echo "Verify:  ss -tulpn · ufw status verbose (or nft list ruleset) · fail2ban-client status sshd · systemctl list-timers 'cf-*'"
