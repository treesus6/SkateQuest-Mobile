#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fixtures="$ROOT/scripts/moderation-proof-local"
temp="$(mktemp -d -t skq-mod-web-XXXXXX)"
trap '(cd "$temp"; supabase stop --no-backup >/dev/null 2>&1 || true); rm -rf -- "$temp"' EXIT
cd "$temp"; supabase init; supabase start >/dev/null
umask 077; supabase status -o env > local-status.env
source local-status.env
test "$API_URL" = 'http://127.0.0.1:54321'; [[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
export CHECKOUT="$ROOT" API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction \
 -f "$fixtures/api-schema.sql" -f "$fixtures/skatetv-block-baseline.sql" \
 -f "$fixtures/insert-policy-proposal.sql" -f "$fixtures/subject-read-policy-proposal.sql" \
 -f "$fixtures/skatetv-report-proposal.sql" -f "$fixtures/skatetv-block-proposal.sql" \
 -f "$fixtures/skatetv-hide-proposal.sql" -f "$ROOT/scripts/moderation-web-qa/profile.sql"
for attempt in {1..30}; do
 if curl -fsS -o /dev/null "$API_URL/rest/v1/user_reports?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
 [[ "$attempt" != 30 ]] || exit 3; sleep 1
done
export EXPO_PUBLIC_SUPABASE_URL="$API_URL" EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" EXPO_PUBLIC_ENV=staging EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_SENTRY_DSN='' EXPO_PUBLIC_POSTHOG_KEY=''
cd "$ROOT"; npm run export:web
node scripts/moderation-web-qa/smoke.mjs
