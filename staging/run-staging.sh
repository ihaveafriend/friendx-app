#!/usr/bin/env bash
set -euo pipefail
umask 077

# Isolated loopback-only staging stack for FriendX App Step 2 Milestone A.
# Never modifies live id.friendx.top (:3935), live Day1 (:3920), or Nginx.
SDIR="/var/lib/friendx-app-staging"
mkdir -p "$SDIR"
chmod 700 "$SDIR"

FID_PORT="${STAGING_FID_PORT:-14035}"
DAY1_PORT="${STAGING_DAY1_PORT:-14020}"
API_PORT="${STAGING_API_PORT:-14003}"
PREVIEW_PORT="${STAGING_PREVIEW_PORT:-14004}"
FID_CFG="$SDIR/friend-id-staging.json"
TOKEN_FILE="$SDIR/day1-internal.token"

if [ ! -f "$FID_CFG" ]; then
  node /opt/friendx-app/staging/friend-id-staging/init-staging.mjs "$FID_CFG" "$FID_PORT" "$PREVIEW_PORT" "$SDIR/friend-id-staging.sqlite" "http://127.0.0.1:3910/"
fi
if [ ! -f "$TOKEN_FILE" ]; then
  node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))' > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi
INTERNAL_TOKEN="$(cat "$TOKEN_FILE")"

pids=()
cleanup() {
  for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done
}
trap cleanup EXIT INT TERM

FRIEND_ID_CONFIG="$FID_CFG" node /opt/friendx-app/staging/friend-id-staging/server.mjs &
pids+=($!)

(cd /opt/friendx-app/staging/day1-tenant && DAY1_TENANT_INTERNAL_TOKEN="$INTERNAL_TOKEN" /opt/friend-day1/backend/.venv/bin/uvicorn service:app --host 127.0.0.1 --port "$DAY1_PORT" --log-level warning) &
pids+=($!)

FRIEND_ID_CONFIG="$FID_CFG" STAGING_API_PORT="$API_PORT" STAGING_PREVIEW_PORT="$PREVIEW_PORT" DAY1_TENANT_WORKER_URL="http://127.0.0.1:$DAY1_PORT" DAY1_TENANT_INTERNAL_TOKEN="$INTERNAL_TOKEN" STAGING_TENANT_DB="$SDIR/day1-tenants.sqlite" node /opt/friendx-app/friendx-app-api-candidate/staging-server.mjs &
pids+=($!)

python3 /opt/friendx-app/friendx-app-wrapper/tests/preview_server.py "$PREVIEW_PORT" >/dev/null &
pids+=($!)

echo "Staging stack started (loopback only):"
echo "  Friend ID staging : http://127.0.0.1:$FID_PORT/.well-known/openid-configuration"
echo "  Day1 tenant worker: http://127.0.0.1:$DAY1_PORT/health"
echo "  FriendX App API   : http://127.0.0.1:$API_PORT/v1/capabilities"
echo "  Wrapper Preview   : http://127.0.0.1:$PREVIEW_PORT/app/preview.html?staging=1"
echo "Press Ctrl+C to stop."
wait
