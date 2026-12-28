#!/usr/bin/env bash
# Creates and destroys only an isolated local Supabase project. Never link.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export CHECKOUT="${CHECKOUT:-$(pwd)}"
test -f "$CHECKOUT/package.json"
for bin in supabase docker psql ffmpeg node curl; do command -v "$bin" >/dev/null || { echo "Missing required local binary: $bin" >&2; exit 2; }; done
docker info >/dev/null 2>&1 || { echo 'Docker daemon unavailable; cannot prove real Auth, Storage or REST.' >&2; exit 2; }
supabase --version
tmp="$(mktemp -d -t sq-proof-local-XXXXXX)"
cleanup() {
  (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true)
  rm -rf "$tmp"
}
trap cleanup EXIT
cd "$tmp"
supabase init
# No production project ref is written or requested. New disposable local stack.
supabase start
umask 077
supabase status -o env > local-status.env
# shellcheck disable=SC1091
source local-status.env
export API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL
node - <<'JS'
const assert=require('node:assert/strict');
for (const key of ['API_URL','DB_URL']) {
  const url = new URL(process.env[key] || '');
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Not a local URL: '+key);
  if(key==='DB_URL'){ assert(['postgres:', 'postgresql:'].includes(url.protocol)); }
}
assert(process.env.ANON_KEY && process.env.SERVICE_ROLE_KEY,'local keys absent');
JS
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$SCRIPT_DIR/prior-qa-schema.sql"
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$SCRIPT_DIR/judge-api-fixture.sql" -f "$SCRIPT_DIR/current-live-functions.sql" -f "$SCRIPT_DIR/judge-api-permissions.sql"
# API schema refresh can lag transaction commit. Poll only the disposable local API.
for attempt in {1..30}; do
  if curl -fsS -o /dev/null "$API_URL/rest/v1/media?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
  if [[ "$attempt" == 30 ]]; then echo 'Local REST schema did not become visible' >&2; exit 3; fi
  sleep 1
done
# Original non-musical synthetic pixels, no vocals/music or outside footage.
export FIXTURE_VIDEO="$tmp/proof.mp4"
ffmpeg -v error -f lavfi -i color=c=blue:s=160x160:r=10 -t 1 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$FIXTURE_VIDEO"
node "$SCRIPT_DIR/api-smoke.mjs"
