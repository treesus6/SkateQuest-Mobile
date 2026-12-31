#!/usr/bin/env bash
# Local-only Supabase QA; never link to a remote project.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export CHECKOUT="$ROOT"
for bin in supabase docker psql ffmpeg node curl; do command -v "$bin" >/dev/null || { echo "Missing required local binary: $bin" >&2; exit 2; }; done
docker info >/dev/null 2>&1 || { echo 'Docker daemon unavailable'; exit 2; }
tmp="$(mktemp -d -t sq-progression-api-XXXXXX)"
cleanup(){ (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true); rm -rf "$tmp"; }
trap cleanup EXIT
cd "$tmp";supabase init;supabase start
umask 077;supabase status -o env > local-status.env
# shellcheck disable=SC1091
source local-status.env
export API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL
node - <<'JS'
const assert=require('node:assert/strict');for(const key of ['API_URL','DB_URL']){const url=new URL(process.env[key]||'');assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname));}assert(process.env.ANON_KEY&&process.env.SERVICE_ROLE_KEY);
JS
p="$ROOT/scripts/challenge-identity-proof-local"
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$p/prior-qa-schema.sql"
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$p/judge-api-fixture.sql" -f "$p/current-live-functions.sql" -f "$p/judge-api-permissions.sql" -f "$p/challenge-identity-proposal.sql" -f "$ROOT/scripts/mission-progression-api/schema-extra.sql"
for name in 20261231104503_verified_mission_progression 20261231105054_virtual_spot_hunts 20261231105431_private_skate_passport_recap 20261231105729_rotating_skill_proof_challenges 20261231110017_targeted_challenge_auth_ownership; do f="$ROOT/supabase/migrations/$name.sql"; test -f "$f"; psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -f "$f"; done
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -c "notify pgrst,'reload schema'"
for attempt in {1..30}; do
 if curl -fsS -o /dev/null "$API_URL/rest/v1/media?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
 if [[ "$attempt" == 30 ]]; then echo 'Local REST schema did not become visible';exit 3;fi;sleep 1
done
export FIXTURE_VIDEO="$tmp/synthetic.mp4"
ffmpeg -v error -f lavfi -i color=c=blue:s=160x160:r=10 -t 1 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$FIXTURE_VIDEO"
node "$ROOT/scripts/mission-progression-api/api-smoke.mjs"
