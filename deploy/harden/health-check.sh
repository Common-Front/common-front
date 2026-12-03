#!/usr/bin/env bash
# Common Front health check. Alerts the admin out-of-band when something that would
# cause an outage or a silent DoS appears: app down, HTTPS failing, cert expiring,
# or disk nearly full. Install to /usr/local/sbin/cf-health-check.sh (chmod 700).
set -uo pipefail

ADMIN="${CF_ADMIN_EMAIL:-admin@commonfront.app}"
DOMAIN="${CF_DOMAIN:-commonfront.app}"
APP_URL="${CF_APP_URL:-http://127.0.0.1:8080/api/meta}"
DISK_PCT_MAX="${CF_DISK_PCT_MAX:-85}"
CERT_DAYS_MIN="${CF_CERT_DAYS_MIN:-10}"
problems=()

# 1. Service active
systemctl is-active --quiet common-front || problems+=("common-front service is NOT active")

# 2. App responds locally
curl -fsS -o /dev/null --max-time 6 "$APP_URL" || problems+=("app not responding at $APP_URL")

# 3. Public HTTPS responds
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "https://$DOMAIN/" || echo 000)
[ "$code" = "200" ] || problems+=("https://$DOMAIN returned $code")

# 4. Disk usage on /
used=$(df -P / | awk 'NR==2{gsub("%","",$5); print $5}')
[ -n "$used" ] && [ "$used" -ge "$DISK_PCT_MAX" ] 2>/dev/null && problems+=("disk / at ${used}% (>= ${DISK_PCT_MAX}%)")

# 5. TLS cert days remaining
end=$(echo | openssl s_client -servername "$DOMAIN" -connect "$DOMAIN:443" 2>/dev/null \
      | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
if [ -n "$end" ]; then
  end_s=$(date -d "$end" +%s 2>/dev/null || echo 0)
  now_s=$(date +%s)
  days=$(( (end_s - now_s) / 86400 ))
  [ "$end_s" != "0" ] && [ "$days" -lt "$CERT_DAYS_MIN" ] && problems+=("TLS cert for $DOMAIN expires in ${days}d (< ${CERT_DAYS_MIN}d)")
fi

# 6. Maintenance tasks (backup / integrity / sweep): report FAIL or staleness.
#    Only alarms when a status file exists, so uninstalled tasks never trip this.
MAINT_DIR="${CF_MAINT_DIR:-/var/lib/common-front/maint}"
MAINT_MAX_AGE_H="${CF_MAINT_MAX_AGE_H:-30}"
for task in backup integrity sweep; do
  f="$MAINT_DIR/$task.status"
  [ -f "$f" ] || continue
  state=$(awk '{print $1; exit}' "$f" 2>/dev/null)
  if [ "$state" = "FAIL" ]; then
    problems+=("maintenance '$task' FAIL: $(head -c 200 "$f")")
  else
    mtime=$(stat -c %Y "$f" 2>/dev/null || echo 0)
    age_h=$(( ( $(date +%s) - mtime ) / 3600 ))
    [ "$mtime" != "0" ] && [ "$age_h" -gt "$MAINT_MAX_AGE_H" ] \
      && problems+=("maintenance '$task' stale: last ran ${age_h}h ago (> ${MAINT_MAX_AGE_H}h)")
  fi
done

if [ "${#problems[@]}" -eq 0 ]; then exit 0; fi

BODY=$(printf '%s\n' "Common Front health check on $(hostname) at $(date -Is):" "" "${problems[@]}")
command -v mail >/dev/null 2>&1 && printf '%s\n' "$BODY" | mail -s "[Common Front] health check: ${#problems[@]} issue(s)" "$ADMIN" || true
logger -t cf-health "health issues: ${problems[*]}"
exit 1
