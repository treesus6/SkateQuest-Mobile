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
# Rehearse scoped CLI deployment in the actual disposable Auth stack, not historical replay.
test "$API_URL" = 'http://127.0.0.1:54321'
[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
test ! -e supabase/.temp/project-ref
test ! -d supabase/migrations || test -z "$(ls -A supabase/migrations)"
mkdir -p supabase/migrations
sql(){ psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "$1"; }
# Add a genuine synthetic Auth account and legacy public.users/profile/challenge rows.
# This explicitly models an older user with preexisting progress, not production data.
legacy_id="$(node - <<'JS'
const {createRequire}=require('node:module');const {randomUUID}=require('node:crypto');
const {createClient}=createRequire(process.env.CHECKOUT+'/package.json')('@supabase/supabase-js');
(async()=>{const c=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});const {data,error}=await c.auth.admin.createUser({email:randomUUID()+'@example.invalid',password:'Synthetic-'+randomUUID()+'!9',email_confirm:true});if(error)throw error;process.stdout.write(data.user.id);})().catch(e=>{console.error(e.message);process.exit(1)});
JS
)"
[[ "$legacy_id" =~ ^[0-9a-f-]{36}$ ]]
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -v legacy_id="$legacy_id" <<'SQL'
insert into public.users(id) values (:'legacy_id');
insert into public.profiles(id,xp,level,skill_level) values (:'legacy_id',321,3,'beginner');
insert into public.challenges(id,trick,title,challenge_type,challenger_id,issued_by_user_id,xp_reward)
values ('00000000-0000-4000-9000-000000000001','Ollie','Synthetic existing daily challenge','DAILY',:'legacy_id',:'legacy_id',50);
insert into public.user_missions(user_id,challenge_id,progress_current,progress_target)
values (:'legacy_id','00000000-0000-4000-9000-000000000001',1,3);
insert into public.xp_reward_ledger(user_id,reward_key,source,xp_amount,applied_at)
values (:'legacy_id','synthetic-prior-reward','legacy_fixture',321,now());
SQL
# Synthetic marker for existing ledger ordering only. Never copy/replay historical SQL.
printf '%s\n' 'select 1; -- synthetic prior ledger marker' > supabase/migrations/20261230114247_fixture_prior_ledger_marker.sql
supabase migration up --local
names=(20261231104503_verified_mission_progression 20261231105054_virtual_spot_hunts 20261231105431_private_skate_passport_recap 20261231105729_rotating_skill_proof_challenges 20261231110017_targeted_challenge_auth_ownership)
hashes=(30210464e6f3de2bef6fe78ed10e301446e0efe5 7300844722d2d81dd201fbe70c43406fdb187194 b87f16e181db343bc8778e07ade325e4894ee253 429091001182442fed48cdc012381f6cc7e88570 4ae60a24bb471534ab912228172d9b5dab76eab1)
for i in "${!names[@]}"; do
 f="$ROOT/supabase/migrations/${names[$i]}.sql"
 test "$(git hash-object "$f")" = "${hashes[$i]}"
 cp "$f" "supabase/migrations/${names[$i]}.sql"
 sha256sum "supabase/migrations/${names[$i]}.sql"
done
snapshot(){ sql "select md5(coalesce((select jsonb_agg(to_jsonb(p) order by p.id)::text from public.profiles p),'') || coalesce((select jsonb_agg(to_jsonb(c) order by c.id)::text from public.challenges c),'') || coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from public.user_missions m),'') || coalesce((select jsonb_agg(to_jsonb(x) order by x.id)::text from public.xp_reward_ledger x),'') || coalesce((select jsonb_agg(to_jsonb(s) order by s.id)::text from public.skate_spots s),'') || coalesce((select to_jsonb(l)::text from supabase_migrations.schema_migrations l where l.version='20261230114247'),''))"; }
baseline="$(snapshot)"
last="supabase/migrations/${names[4]}.sql"
# Deliberate failure in the fifth transaction, before COMMIT, proves resumability
# after the first four migrations have already committed (not all-five atomicity).
python3 - "$last" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1]);s=p.read_bytes()
assert s.endswith(b'commit;\n') and s.count(b'commit;') == 1
p.write_bytes(s[:-8]+b'select 1/0;\ncommit;\n')
PY
if supabase migration up --local > expected-failure.log 2>&1; then echo 'Unexpected invalid migration success'; exit 4; fi
cat expected-failure.log; grep -qi 'division by zero' expected-failure.log
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version in ('20261231104503','20261231105054','20261231105431','20261231105729')")" = 4
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version='20261231110017'")" = 0
test "$(sql "select count(*) from pg_constraint where conrelid='public.challenges'::regclass and conname in ('challenges_challenger_id_fkey','challenges_issued_by_user_id_fkey') and confrelid='public.users'::regclass and convalidated")" = 2
test "$(snapshot)" = "$baseline"
echo 'PASS first four versions recorded; fifth failure rolled back both FK changes, preserved legacy rows/progress/XP and prior ledger.'
cp "$ROOT/supabase/migrations/${names[4]}.sql" "$last"
supabase migration up --local
for name in "${names[@]}"; do
 version="${name%%_*}"; label="${name#*_}"
 test "$(sql "select count(*) from supabase_migrations.schema_migrations where version='$version' and name='$label' and cardinality(statements)>0")" = 1
done
test "$(sql "select count(*) from pg_constraint where conrelid='public.challenges'::regclass and confrelid='auth.users'::regclass and convalidated and ((conname='challenges_challenger_id_fkey' and confdeltype='c') or (conname='challenges_issued_by_user_id_fkey' and confdeltype='n'))")" = 2
test "$(snapshot)" = "$baseline"
supabase migration list --local
supabase migration up --local
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version in ('20261231104503','20261231105054','20261231105431','20261231105729','20261231110017')")" = 5
test "$(snapshot)" = "$baseline"
echo 'PASS all five exact versions recorded once, retry no-op, legacy rows and XP unchanged; auth FKs validated with original delete actions.'
# Remove only the synthetic legacy identity row, keeping its actual Auth account.
# Older data remains attached to Auth; subsequent API test starts with zero public.users.
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -v legacy_id="$legacy_id" <<'SQL'
delete from public.users where id=:'legacy_id';
SQL
test "$(snapshot)" = "$baseline"
echo 'PASS legacy public.users row removal no longer cascades or nulls existing challenge identity; Auth identity remains.'
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 -c "notify pgrst,'reload schema'"
for attempt in {1..30}; do
 if curl -fsS -o /dev/null "$API_URL/rest/v1/media?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
 if [[ "$attempt" == 30 ]]; then echo 'Local REST schema did not become visible';exit 3;fi;sleep 1
done
export FIXTURE_VIDEO="$tmp/synthetic.mp4"
ffmpeg -v error -f lavfi -i color=c=blue:s=160x160:r=10 -t 1 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$FIXTURE_VIDEO"
node "$ROOT/scripts/mission-progression-api/api-smoke.mjs"
