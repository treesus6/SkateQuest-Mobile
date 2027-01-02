#!/usr/bin/env bash
# Disposable only. The later marker models ledger ordering, not the session schema.
set -euo pipefail
test "$API_URL" = 'http://127.0.0.1:54321'
[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
test ! -e supabase/.temp/project-ref
test -f supabase/config.toml
test ! -d supabase/migrations || test -z "$(ls -A supabase/migrations)"
mkdir -p supabase/migrations
sql(){ psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "$1"; }
role=20261227090000_restore_crew_member_roles.sql
source="$CHECKOUT/supabase/migrations/$role"
test "$(git hash-object "$source")" = 0490798eb9d5f1d78d197b98e11eda231babe997
# A local-only marker ensures later-version ordering is actually exercised.
printf '%s\n' 'select 1; -- synthetic ledger ordering marker only' > supabase/migrations/20261230114247_fixture_later_ledger_marker.sql
supabase migration up --local
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version='20261230114247'")" = 1
snapshot(){ sql "select md5(coalesce((select jsonb_agg(to_jsonb(cm)-'role' order by cm.id)::text from public.crew_members cm),'') || coalesce((select jsonb_agg(to_jsonb(c) order by c.id)::text from public.crews c),'') || coalesce((select jsonb_agg(to_jsonb(m) order by m.conversation_id,m.user_id)::text from public.conversation_members m),'') || coalesce((select jsonb_agg(to_jsonb(p) order by p.policyname)::text from pg_policies p where p.tablename='crew_members'),'') || coalesce((select jsonb_agg(to_jsonb(l) order by l.version)::text from supabase_migrations.schema_migrations l where l.version='20261230114247'),''))"; }
absent(){ test "$(sql "select count(*) from information_schema.columns where table_schema='public' and table_name='crew_members' and column_name='role'")" = 0
test "$(sql "select to_regprocedure('private.derive_crew_member_role()') is null")" = t
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version='20261227090000'")" = 0; }
baseline="$(snapshot)"
absent
# Inject failure INSIDE original transaction, before its COMMIT (never after).
python3 - "$source" "supabase/migrations/$role" <<'PY'
from pathlib import Path
import sys
s=Path(sys.argv[1]).read_bytes()
assert s.endswith(b'commit;\n') and s.count(b'commit;') == 1
Path(sys.argv[2]).write_bytes(s[:-8]+b'select 1/0;\ncommit;\n')
PY
if supabase migration up --local --include-all > expected-failure.log 2>&1; then echo 'Unexpected invalid migration success'; exit 4; fi
cat expected-failure.log
grep -qi 'division by zero' expected-failure.log
absent
test "$(snapshot)" = "$baseline"
echo 'PASS failed older role migration rolled back; prior rows, policy and later ledger marker unchanged'
cp "$source" "supabase/migrations/$role"
cmp "$source" "supabase/migrations/$role"
sha256sum "supabase/migrations/$role"
supabase migration up --local --include-all
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version='20261227090000' and name='restore_crew_member_roles' and cardinality(statements)>0")" = 1
test "$(sql "select count(*) from public.crew_members cm join public.crews c on c.id=cm.crew_id where cm.role is distinct from case when c.created_by=cm.user_id then 'owner' else 'member' end")" = 0
test "$(snapshot)" = "$baseline"
supabase migration list --local
supabase migration up --local --include-all
test "$(sql "select count(*) from supabase_migrations.schema_migrations where version='20261227090000'")" = 1
test "$(snapshot)" = "$baseline"
echo 'PASS exact older role migration recorded once; retry no-op, no row/policy drift. Owner DELETE proposal still separate.'
