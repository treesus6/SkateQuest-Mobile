#!/usr/bin/env bash
# Disposable isolated Supabase stack; never link to a remote project.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export CHECKOUT="${CHECKOUT:-$(pwd)}"
test -f "$CHECKOUT/package.json"
for bin in supabase docker psql node curl; do command -v "$bin" >/dev/null; done
docker info >/dev/null 2>&1
tmp="$(mktemp -d -t skq-moderation-api-XXXXXX)"
cleanup(){ (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true); rm -rf -- "$tmp"; }
trap cleanup EXIT
cd "$tmp"; supabase init; supabase start
umask 077; supabase status -o env > local-status.env
source local-status.env
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
node - <<'JS'
const a=require('node:assert/strict');
const api=new URL(process.env.API_URL),db=new URL(process.env.DB_URL);
a(api.origin==='http://127.0.0.1:54321'&&api.pathname==='/');
a(db.hostname==='127.0.0.1'&&db.port==='54322'&&['postgres:','postgresql:'].includes(db.protocol));
a(process.env.ANON_KEY&&process.env.SERVICE_ROLE_KEY);
JS
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/api-schema.sql" -f "$HERE/skatetv-block-baseline.sql"
for attempt in {1..30}; do
  if curl -fsS -o /dev/null "$API_URL/rest/v1/user_reports?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" && curl -fsS -o /dev/null "$API_URL/rest/v1/skatetv_clips?select=id,review_status&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
  if [[ "$attempt" == 30 ]]; then echo 'Local REST schema unavailable'; exit 3; fi
  sleep 1
done
node "$HERE/api-smoke.mjs"
