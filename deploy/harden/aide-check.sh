#!/usr/bin/env bash
# Common Front file-integrity check. Compares the AIDE database to the current
# filesystem and, if anything watched changed, emails the admin out-of-band.
# Install to /usr/local/sbin/cf-aide-check.sh (chmod 700), run by the timer.
#
# Scope is set in /etc/aide/aide.conf.d/ (see README): system binaries, the
# Caddyfile, SSH config, /opt/common-front, and the systemd unit dir — NOT the
# live data dir /var/lib/common-front, which changes constantly.
set -euo pipefail

ADMIN="${CF_ADMIN_EMAIL:-admin@commonfront.app}"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

if aide --check > "$OUT" 2>&1; then
  exit 0   # no changes
fi

# aide exits non-zero when differences are found. Notify, don't auto-remediate.
SUBJECT="[Common Front] file-integrity changes on $(hostname)"
if command -v mail >/dev/null 2>&1; then
  mail -s "$SUBJECT" "$ADMIN" < "$OUT" || true
fi
# Also mirror to the journal so the Phase-2 security log can pick up the event count.
logger -t cf-aide "integrity changes detected ($(grep -c '^' "$OUT") lines) — admin notified"
exit 1
