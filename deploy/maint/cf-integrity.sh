#!/usr/bin/env bash
# Common Front daily integrity check. Independently verifies the public-record
# hash chain and the signed registry against the LIVE site using the standalone
# verifiers. For a real tamper proof, pin the keys out-of-band in the service
# env (CF_RECORD_PUBKEY, CF_REGISTRY_SIGNER); without pins it still catches a
# broken/forked chain and content drift, with the verifier's own warning.
# No email: logs to journald and writes a status file the health check surfaces.
# Install to /usr/local/sbin/cf-integrity.sh (chmod 755, owned root).
set -uo pipefail
APP_DIR="${CF_APP_DIR:-/opt/common-front}"
MAINT_DIR="${CF_MAINT_DIR:-/var/lib/common-front/maint}"
NODE="${CF_NODE:-/usr/bin/node}"
URL="${CF_VERIFY_URL:-https://commonfront.app}"
mkdir -p "$MAINT_DIR" 2>/dev/null || true
cd "$APP_DIR" || { echo "FAIL $(date -Is) cannot cd $APP_DIR" >"$MAINT_DIR/integrity.status"; exit 1; }
rec="$("$NODE" scripts/verify-record.mjs "$URL" ${CF_RECORD_PUBKEY:-} 2>&1)"; rrc=$?
reg="$("$NODE" scripts/verify-registry.mjs "$URL" ${CF_REGISTRY_SIGNER:-} 2>&1)"; grc=$?
if [ $rrc -eq 0 ] && [ $grc -eq 0 ]; then
  logger -t cf-integrity "ok: record+registry verified against $URL"
  echo "OK $(date -Is) record+registry verified against $URL" >"$MAINT_DIR/integrity.status"; exit 0
fi
detail="$(printf '%s | %s' "$rec" "$reg" | tr '\n' ' ' | cut -c1-400)"
logger -t cf-integrity "FAILED record(rc=$rrc) registry(rc=$grc): $detail"
echo "FAIL $(date -Is) record_rc=$rrc registry_rc=$grc :: $detail" >"$MAINT_DIR/integrity.status"; exit 1
