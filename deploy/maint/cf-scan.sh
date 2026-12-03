#!/usr/bin/env bash
# Common Front security + health scanner.
# Runs on a short interval and watches for abuse, errors, tampering and anything
# that looks off, appending findings to an APPEND-ONLY, CONTENT-FREE incident
# logbook. It records only counts, states and thresholds — never IP addresses,
# report content, receipts or identities — so the scanner can never become the
# surveillance the app exists to prevent. A clean run writes nothing to the
# logbook; it only updates the status file the health check reads.
#
# Usage:  cf-scan.sh                 # normal run (writes logbook/state/status)
#         cf-scan.sh --dry-run       # self-test: run every check, write NOTHING
#
# Install to /usr/local/sbin/cf-scan.sh (chmod 755, root). Runs as the app user.
set -uo pipefail

DRYRUN=0
case "${1:-}" in --dry-run|--self-test|-n) DRYRUN=1 ;; esac

MAINT_DIR="${CF_MAINT_DIR:-/var/lib/common-front/maint}"
APP_DIR="${CF_APP_DIR:-/opt/common-front}"
NODE="${CF_NODE:-/usr/bin/node}"
URL="${CF_SCAN_URL:-http://127.0.0.1:8080}"
BACKUP_DIR="${CF_BACKUP_DIR:-/var/lib/common-front/backups}"
LOG="$MAINT_DIR/incidents.log"
STATE="$MAINT_DIR/scan.state"
STATUS="$MAINT_DIR/scan.status"

REPORTS_DELTA="${CF_SCAN_REPORTS_DELTA:-100}"
EVIDENCE_DELTA="${CF_SCAN_EVIDENCE_DELTA:-50}"
APPEALS_DELTA="${CF_SCAN_APPEALS_DELTA:-25}"
DISK_WARN="${CF_SCAN_DISK_WARN:-85}"
DISK_CRIT="${CF_SCAN_DISK_CRIT:-95}"
BACKUP_MAX_H="${CF_SCAN_BACKUP_MAX_H:-30}"
ERR_WINDOW="${CF_SCAN_WINDOW:-1h}"
ERR_MAX="${CF_SCAN_ERR_MAX:-20}"
LOG_MAX="${CF_SCAN_LOG_MAX:-5000}"

mkdir -p "$MAINT_DIR" 2>/dev/null || true
now="$(date -Is)"
worst="OK"; summary=""

say() { [ "$DRYRUN" = 1 ] && echo "$@"; return 0; }

incident() { # <SEV> <check> <content-free detail>
  if [ "$DRYRUN" = 1 ]; then
    echo "  [would log] $1 $2: $3"
  else
    printf '%s %s %-14s %s\n' "$now" "$1" "$2" "$3" >> "$LOG"
    logger -t cf-scan "$1 $2: $3" 2>/dev/null || true
  fi
  summary="$summary $1/$2"
  if [ "$1" = CRIT ]; then worst=CRIT; elif [ "$1" = WARN ] && [ "$worst" != CRIT ]; then worst=WARN; fi
}

[ "$DRYRUN" = 1 ] && { echo "cf-scan self-test ($now) — NOTHING will be written"; echo "  app URL:    $URL"; echo "  maint dir:  $MAINT_DIR"; }

prev_reports=0; prev_appeals=0; prev_holds=0; prev_evidence=0; prev_seq=0; prev_codehash=""
if [ -f "$STATE" ]; then
  read -r prev_reports prev_appeals prev_holds prev_evidence prev_seq prev_codehash < "$STATE" 2>/dev/null || true
fi

# 1) app reachable + content-free counters
snap="$("$NODE" -e '
const u=process.argv[1];
fetch(u+"/api/transparency").then(r=>{if(!r.ok)throw new Error("http "+r.status);return r.json();}).then(j=>{
  const o=j.open||{}, rec=j.record||{};
  console.log([o.reports||0,o.appeals||0,o.activeLegalHolds||0,j.storedEvidenceFiles||0,rec.seq||rec.count||0].join(" "));
}).catch(e=>{console.error(String(e&&e.message||e));process.exit(2);});
' "$URL" 2>/dev/null)"
if [ -z "$snap" ]; then
  incident CRIT app-down "transparency endpoint unreachable at $URL"
  cur_reports=$prev_reports; cur_appeals=$prev_appeals; cur_holds=$prev_holds; cur_evidence=$prev_evidence; cur_seq=$prev_seq
else
  read -r cur_reports cur_appeals cur_holds cur_evidence cur_seq <<< "$snap"
  say "  transparency: OK (open reports=$cur_reports evidence=$cur_evidence appeals=$cur_appeals legal-holds=$cur_holds)"
  if [ -f "$STATE" ]; then
    d_rep=$((cur_reports-prev_reports)); d_ev=$((cur_evidence-prev_evidence))
    d_ap=$((cur_appeals-prev_appeals)); d_hold=$((cur_holds-prev_holds))
    say "  deltas:       reports $d_rep, evidence $d_ev, appeals $d_ap, holds $d_hold (since last snapshot)"
    [ "$d_rep"  -gt "$REPORTS_DELTA"  ] && incident WARN report-spike   "open reports +$d_rep since last scan (threshold $REPORTS_DELTA)"
    [ "$d_ev"   -gt "$EVIDENCE_DELTA" ] && incident WARN evidence-spike "stored evidence +$d_ev since last scan (threshold $EVIDENCE_DELTA)"
    [ "$d_ap"   -gt "$APPEALS_DELTA"  ] && incident WARN appeal-spike   "open appeals +$d_ap since last scan (threshold $APPEALS_DELTA)"
    [ "$d_hold" -gt 0 ] && incident WARN legal-hold "active legal holds +$d_hold (now $cur_holds) -- confirm this is expected"
  else
    say "  deltas:       (no prior snapshot — first run, no deltas yet)"
  fi
fi

# 2) code integrity
cur_codehash="$( { cat "$APP_DIR"/server/*.js "$APP_DIR"/public/js/*.js "$APP_DIR"/public/shared/*.js 2>/dev/null | sha256sum | cut -d' ' -f1; } 2>/dev/null )"
if [ -z "$cur_codehash" ]; then
  say "  code hash:    could NOT read app code under $APP_DIR (check CF_APP_DIR)"
else
  say "  code hash:    ${cur_codehash:0:12}… ($( [ -n "$prev_codehash" ] && echo 'compared to prior' || echo 'baseline — nothing to compare yet'))"
  if [ -n "$prev_codehash" ] && [ "$cur_codehash" != "$prev_codehash" ]; then
    incident WARN code-changed "app code hash changed -- confirm it matches a deploy"
  fi
fi

# 3) disk
use="$(df -P "$MAINT_DIR" 2>/dev/null | awk 'NR==2{gsub("%","",$5);print $5}')"
say "  disk:         ${use:-?}% used"
if [ -n "${use:-}" ]; then
  if   [ "$use" -ge "$DISK_CRIT" ]; then incident CRIT disk "data partition ${use}% full (crit $DISK_CRIT%)"
  elif [ "$use" -ge "$DISK_WARN" ]; then incident WARN disk "data partition ${use}% full (warn $DISK_WARN%)"; fi
fi

# 4) backup freshness
if [ -d "$BACKUP_DIR" ]; then
  newest="$(find "$BACKUP_DIR" -type f -printf '%T@\n' 2>/dev/null | sort -rn | head -1)"
  if [ -n "${newest:-}" ]; then
    age_h=$(( ( $(date +%s) - ${newest%.*} ) / 3600 ))
    say "  backup:       newest is ${age_h}h old (max ${BACKUP_MAX_H}h)"
    [ "$age_h" -gt "$BACKUP_MAX_H" ] && incident WARN backup "newest backup is ${age_h}h old (max ${BACKUP_MAX_H}h)"
  else
    incident WARN backup "no backup files found in $BACKUP_DIR"
  fi
else
  say "  backup:       dir $BACKUP_DIR not present (skipped)"
fi

# 5) application errors (best-effort)
errc="$(journalctl -u common-front -p err --since "-$ERR_WINDOW" --no-pager 2>/dev/null | grep -c . || true)"
if [ -n "${errc:-}" ] && [ "$errc" != "0" ]; then
  say "  journal:      $errc service errors in the last $ERR_WINDOW (threshold $ERR_MAX)"
  [ "$errc" -gt "$ERR_MAX" ] && incident WARN app-errors "$errc service errors in the last $ERR_WINDOW (threshold $ERR_MAX)"
else
  say "  journal:      no errors readable as this user in $ERR_WINDOW (0 or no access)"
fi

if [ "$DRYRUN" = 1 ]; then
  echo "cf-scan self-test result: $worst${summary:+ —$summary}"
  echo "(nothing written — run without --dry-run to arm it)"
  exit 0
fi

printf '%s %s %s %s %s %s\n' "$cur_reports" "$cur_appeals" "$cur_holds" "$cur_evidence" "$cur_seq" "$cur_codehash" > "$STATE"
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt "$LOG_MAX" ]; then
  tail -n "$LOG_MAX" "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi
if [ "$worst" = OK ]; then echo "OK $now no incidents" > "$STATUS"
else echo "$worst $now$summary" > "$STATUS"; fi
exit 0
