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
   cd "$dir"; supabase init; supabase start > start.log 2>&1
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
   # Apply the byte-for-byte #488 review-only proposal to the disposable local DB only.
   psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$HERE/challenge-identity-proposal.sql"
   # New schema cache may take a moment to refresh.
   for attempt in {1..30}; do
     if curl -fsS -o /dev/null "$API_URL/rest/v1/media?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
     if [[ "$attempt" == 30 ]]; then echo 'Local proof schema not visible' >&2; exit 3; fi
     sleep 1
   done
   export CHECKOUT="${GITHUB_WORKSPACE:?}" FIXTURE_STATE="$dir/fixture.json" FIXTURE_VIDEO="$dir/proof.mp4"
   ffmpeg -v error -f lavfi -i color=c=blue:s=160x160:r=10 -t 1 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$FIXTURE_VIDEO"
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
