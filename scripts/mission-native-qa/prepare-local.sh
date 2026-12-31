#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
phase="${1:?init|seed|stop required}"
pointer=/tmp/skq-proof-android-local.pointer
case "$phase" in
 init)
  test ! -e "$pointer";dir="$(mktemp -d -t skq-proof-android-local-XXXXXX)";chmod 700 "$dir";printf '%s\n' "$dir" > "$pointer"
  cd "$dir";supabase init;supabase start > start.log 2>&1;umask 077;supabase status -o env > local-status.env;source local-status.env
  test "$API_URL" = 'http://127.0.0.1:54321';printf '%s' "$ANON_KEY" > public-anon-key;supabase stop --no-backup > stop.log 2>&1;;
 seed)
  dir="$(cat "$pointer")";[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]];cd "$dir";supabase start > start.log 2>&1
  umask 077;supabase status -o env > local-status.env;source local-status.env;export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY CHECKOUT="$ROOT" FIXTURE_STATE="$dir/fixture.json" FIXTURE_VIDEO="$dir/proof.mp4"
  test "$API_URL" = 'http://127.0.0.1:54321';test "$ANON_KEY" = "$(cat public-anon-key)";[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
  p="$ROOT/scripts/challenge-identity-proof-local"
  psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$p/prior-qa-schema.sql"
  psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$p/judge-api-fixture.sql" -f "$p/current-live-functions.sql" -f "$p/judge-api-permissions.sql" -f "$p/challenge-identity-proposal.sql" -f "$ROOT/scripts/mission-progression-api/schema-extra.sql" -f "$ROOT/scripts/mission-native-qa/ui-overlay.sql"
  for name in 20261231104503_verified_mission_progression 20261231105054_virtual_spot_hunts 20261231105431_private_skate_passport_recap 20261231105729_rotating_skill_proof_challenges 20261231110017_targeted_challenge_auth_ownership; do psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$ROOT/supabase/migrations/$name.sql";done
  psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -c "notify pgrst,'reload schema'"
  ffmpeg -v error -f lavfi -i color=c=blue:s=160x160:r=10 -t 1 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$FIXTURE_VIDEO"
  node "$ROOT/scripts/mission-native-qa/fixture.mjs" seed;;
 stop)
  [[ -e "$pointer" ]] || exit 0;dir="$(cat "$pointer")";[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]];(cd "$dir";supabase stop --no-backup >/dev/null 2>&1 || true);rm -rf -- "$dir"; rm -- "$pointer";;
 *) exit 2;;
esac
