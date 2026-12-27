#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export CHECKOUT="${CHECKOUT:-$(pwd)}"
test -f "$CHECKOUT/package.json"
for bin in supabase docker psql node curl; do command -v "$bin" >/dev/null || { echo "Missing local binary: $bin" >&2; exit 2; }; done
docker info >/dev/null 2>&1 || { echo 'Docker daemon unavailable' >&2; exit 2; }
tmp="$(mktemp -d -t sq-notification-local-XXXXXX)"
cleanup() {
  (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true)
  rm -rf "$tmp"
}
trap cleanup EXIT
cd "$tmp"
supabase init
supabase start
umask 077
supabase status -o env > local-status.env
source local-status.env
export API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL
node - <<'JS'
const assert=require('node:assert/strict');
for(const key of ['API_URL','DB_URL']){
  const url=new URL(process.env[key]||'');
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Nonlocal URL denied: '+key);
}
assert(process.env.ANON_KEY && process.env.SERVICE_ROLE_KEY,'Local keys absent');
JS
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$SCRIPT_DIR/schema.sql"
if [[ "${VERIFY_DELETE_PROPOSAL:-0}" = 1 ]]; then
  psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$SCRIPT_DIR/delete-grant-proposal.sql"
fi
for attempt in {1..30}; do
  if curl -fsS -o /dev/null "$API_URL/rest/v1/notifications?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
  if [[ "$attempt" == 30 ]]; then echo 'Local REST schema did not become visible' >&2; exit 3; fi
  sleep 1
done
node "$SCRIPT_DIR/smoke.mjs"
