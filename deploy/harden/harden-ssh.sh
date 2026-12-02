#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Common Front SSH lockdown — the ONE step that can lock you out, so it is guarded.
#
#   bash deploy/harden/harden-ssh.sh
#
# Phase A (always): create a non-root sudo user and copy your SSH key to it.
# Phase B (only after you confirm the new login works IN A SEPARATE TERMINAL):
#   install the hardening config and reload sshd (disables root + password login).
#
# KEEP YOUR CURRENT root SSH SESSION OPEN until you've verified the new login.
set -euo pipefail

[ "$(id -u)" = "0" ] || { echo "Run as root."; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
USER_NAME="${CF_ADMIN_USER:-cfadmin}"
SRC_KEYS="${CF_SRC_KEYS:-/root/.ssh/authorized_keys}"

echo "==> Phase A: create '$USER_NAME' with your SSH key"
if ! id "$USER_NAME" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$USER_NAME"
fi
usermod -aG sudo "$USER_NAME"
[ -s "$SRC_KEYS" ] || { echo "No key found at $SRC_KEYS — aborting (don't want a passwordless lockout)."; exit 1; }
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "/home/$USER_NAME/.ssh"
install -m 600 -o "$USER_NAME" -g "$USER_NAME" "$SRC_KEYS" "/home/$USER_NAME/.ssh/authorized_keys"
echo "Done. '$USER_NAME' has sudo and your key."
echo
echo "   NOW, in a SEPARATE terminal, verify BOTH of these succeed:"
echo "     ssh -i ~/Downloads/cf_commonfront $USER_NAME@<this-host>"
echo "     sudo -v"
echo

# Phase B — require explicit confirmation from a real terminal.
if [ ! -t 0 ] && [ -z "${CONFIRM_LOCKDOWN:-}" ]; then
  echo "Not an interactive run. Re-run after testing, or set CONFIRM_LOCKDOWN=1 once sure."
  exit 0
fi
ANS="${CONFIRM_LOCKDOWN:-}"
if [ -z "$ANS" ]; then
  printf "Type EXACTLY 'yes-tested' once the new login works to disable root/password SSH: "
  read -r ANS < /dev/tty || true
fi
[ "$ANS" = "yes-tested" ] || [ "$ANS" = "1" ] || { echo "Not confirmed — left root login ENABLED. Nothing changed in sshd."; exit 0; }

echo "==> Phase B: installing SSH hardening"
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
sed "s/^AllowUsers .*/AllowUsers $USER_NAME/" "$HERE/sshd-hardening.conf" > "$TMP"
install -m 644 "$TMP" /etc/ssh/sshd_config.d/10-hardening.conf
if sshd -t; then
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
  echo "Reloaded. Root and password SSH login are now OFF; only '$USER_NAME' via key."
  echo "KEEP THIS SESSION OPEN and reconnect in a new one to confirm before closing it."
else
  echo "!! sshd config test FAILED — removing the hardening file, no reload done."
  rm -f /etc/ssh/sshd_config.d/10-hardening.conf
  exit 1
fi
