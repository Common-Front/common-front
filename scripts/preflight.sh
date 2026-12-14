#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Pre-PR preflight. Run this before publishing a branch / opening a PR so a bad
# change never reaches CI (or, worse, main):
#
#   bash scripts/preflight.sh      # or:  npm run preflight
#
# Three gates, in order of blast radius:
#   1. Secret & data guard — nothing that must stay out of the repo (the
#      federation signing key, DB snapshots, env files, tile artifacts) is
#      tracked or staged. .gitignore already excludes these, but a `git add -f`,
#      a renamed copy, or a pasted key can slip past; this is the backstop.
#   2. Tests  — node --test tests/*.test.js
#   3. i18n   — scripts/check-i18n.mjs
#
# Exits non-zero if any gate fails, and prints what to fix. Changes nothing.
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
step() { printf '\n\033[1m==> %s\033[0m\n' "$1"; }

# ---- 1. Secret / data guard -------------------------------------------------
step "Secret & data guard"

# Anchored on the basename or the extension. Covers: the registry signing key
# (any *registry-key*.json), the public-record key, VAPID keys, any SQLite/DB
# snapshot, env files, and the big tile build artifacts.
guard_re='(^|/)[^/]*registry-key[^/]*\.json$|(^|/)(record-key\.json|vapid\.json)$|\.(db|sqlite|sqlite3|mbtiles)$|\.osm\.pbf$|(^|/)\.env(\..*)?$|(^|/)[^/]*\.env$'

# Check everything git is actually tracking, plus anything staged this moment.
tracked_offenders=$(git ls-files | grep -Ei "$guard_re" || true)
staged_offenders=$(git diff --cached --name-only | grep -Ei "$guard_re" || true)
offenders=$(printf '%s\n%s\n' "$tracked_offenders" "$staged_offenders" | sort -u | sed '/^$/d')

if [ -n "$offenders" ]; then
  echo "  BLOCKED - these files must never be committed:"
  printf '    %s\n' $offenders
  echo "  The federation signing key, DB snapshots and env files stay OUTSIDE the repo."
  fail=1
else
  echo "  ok - no tracked/staged secrets, DB snapshots, env or tile artifacts"
fi

# Second pass: scan the staged diff for an obvious private-key body, in case a
# secret was pasted into an otherwise-innocent file (a filename check wouldn't
# catch that).
if git diff --cached -U0 | grep -Eq '"d"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]{30,}"|-----BEGIN [A-Z ]*PRIVATE KEY-----'; then
  echo "  BLOCKED - a staged change looks like it contains a private key"
  fail=1
fi

# ---- 2. Tests ---------------------------------------------------------------
step "Tests (node --test)"
if node --test tests/*.test.js; then echo "  ok"; else fail=1; fi

# ---- 3. i18n ----------------------------------------------------------------
step "i18n (check-i18n.mjs)"
if node scripts/check-i18n.mjs; then echo "  ok"; else fail=1; fi

# ---- Result -----------------------------------------------------------------
step "Result"
if [ "$fail" -ne 0 ]; then
  echo "  PREFLIGHT FAILED - fix the above before opening a PR."
  exit 1
fi
echo "  preflight passed - safe to publish the branch and open a PR."
