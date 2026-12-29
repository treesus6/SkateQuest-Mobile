#!/usr/bin/env bash
# Startup, seed and stop a disposable runner-local Supabase; never link to production.
set -euo pipefail
phase="${1:?init|seed|stop required}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pointer=/tmp/skq-proof-android-local.pointer
case "$phase" in
 init)
   test ! -e "$pointer"
   dir="$(mktemp -d -t skq-proof-android-local-XXXXXX)"
   chmod 700 "$dir"; printf '%s\n' "$dir" > "$pointer"
   cd "$dir"; supabase init
   python3 - <<'PY'
from pathlib import Path
import re
p=Path('supabase/config.toml')
s=p.read_text()
m=re.search(r'(?ms)^\[auth\.email\][^\n]*\n(.*?)(?=^\[|\Z)',s)
assert m, 'Missing local auth.email configuration'
section,n=re.subn(r'(?m)^enable_confirmations[ \t]*=[ \t]*false[ \t]*$', 'enable_confirmations = true',m.group(1))
assert n==1, 'Unexpected local email confirmation setting'
p.write_text(s[:m.start(1)]+section+s[m.end(1):])
PY
   supabase start > start.log 2>&1
   umask 077; supabase status -o env > local-status.env
   # shellcheck disable=SC1091
   source local-status.env
   export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
   node - <<'JS'
const a=require('node:assert/strict');
const api=new URL(process.env.API_URL);
const db=new URL(process.env.DB_URL);
a(api.origin==='http://127.0.0.1:54321');
a(db.hostname==='127.0.0.1' && db.port==='54322');
a(process.env.ANON_KEY&&process.env.SERVICE_ROLE_KEY);
JS
   printf '%s' "$ANON_KEY" > public-anon-key
   # Free runner RAM during Gradle build. Same local config/project will be restarted
   # afterwards; compare key values before allowing the emulator to connect.
   supabase stop --no-backup > stop.log 2>&1
   ;;
 seed)
   dir="$(cat "$pointer")"; [[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]]
   cd "$dir"; supabase start > start.log 2>&1
   umask 077; supabase status -o env > local-status.env
   source local-status.env
   export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
   node - <<'JS'
const a=require('node:assert/strict'), fs=require('node:fs');
const api=new URL(process.env.API_URL),db=new URL(process.env.DB_URL);
a(api.origin==='http://127.0.0.1:54321'&&api.pathname==='/');
a(db.hostname==='127.0.0.1'&&db.port==='54322');
a(process.env.ANON_KEY===fs.readFileSync('public-anon-key','utf8'),'Local key changed after restart; do not test APK');
JS
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/proof-schema.sql" -f "$HERE/native-overlay.sql"
   # Keep ancillary notification schema, then apply the exact review-only moderation policy locally.
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/notifications-schema.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/moderation-schema.sql" -f "$HERE/insert-policy-proposal.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/presence-overlay.sql" -f "$HERE/presence-migration.sql" -f "$HERE/spot-read-policy-proposal.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/crew-overlay.sql" -f "$HERE/crew-chat-sync.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$HERE/crew-create-count.sql" -f "$HERE/crew-invites.sql" -f "$HERE/crew-role.sql" -f "$HERE/crew-owner-policy.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/referral-overlay.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$HERE/referral-ledger-proposal.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/crew-battle-overlay.sql" -f "$HERE/crew-battle-functions.sql" -f "$HERE/crew-battle-permissions.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$HERE/crew-battle-identity-proposal.sql"
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/seasonal-overlay.sql" -f "$HERE/seasonal-ledger-proposal.sql"
   for attempt in {1..30}; do
     if curl -fsS -o /dev/null "$API_URL/rest/v1/seasonal_events?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY"; then break; fi
     if [[ "$attempt" == 30 ]]; then echo 'Local seasonal schema not visible' >&2; exit 3; fi
     sleep 1
   done
   export CHECKOUT="${GITHUB_WORKSPACE:?}" FIXTURE_STATE="$dir/fixture.json"
   node "$HERE/fixture.mjs" seed
   ;;
 stop)
   [[ -e "$pointer" ]] || exit 0
   dir="$(cat "$pointer")"; [[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]]
   (cd "$dir"; supabase stop --no-backup >/dev/null 2>&1 || true)
   rm -rf -- "$dir"; rm -- "$pointer"
   ;;
 *) exit 2 ;;
esac
