#!/usr/bin/env bash
# Never link to a project or run on production. Temporary stock Supabase only.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="$ROOT/scripts/moderation-proof-local"
tmp="$(mktemp -d -t skq-mod-migration-XXXXXX)"
out=/tmp/skq-moderation-candidate
test ! -e "$out"; mkdir -p "$out"
cleanup(){ (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true); rm -rf -- "$tmp"; }
trap cleanup EXIT
cd "$tmp"; supabase init; supabase start > start.log 2>&1
umask 077; supabase status -o env > local-status.env; source local-status.env
test "$API_URL" = 'http://127.0.0.1:54321'
[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
test ! -e supabase/.temp/project-ref
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY CHECKOUT="$ROOT" STATE="$tmp/state.json"
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$HERE/api-schema.sql" -f "$HERE/skatetv-block-baseline.sql"
# Use the CLI to generate the timestamped name; not a guessed release version.
supabase migration new --help
supabase migration up --help
supabase migration list --help
supabase migration new skatetv_moderation_privacy
shopt -s nullglob
candidates=(supabase/migrations/*_skatetv_moderation_privacy.sql)
test "${#candidates[@]}" -eq 1
file="${candidates[0]}"
version="$(basename "$file" | cut -d_ -f1)"
[[ "$version" =~ ^[0-9]{14}$ ]] && [[ "$version" > 20261230114247 ]]
names=(insert-policy-proposal.sql subject-read-policy-proposal.sql skatetv-report-proposal.sql skatetv-block-proposal.sql skatetv-hide-proposal.sql)
hashes=(d517c5ff2618a22476813aad536242fd83df80c7 3a765f96e418cb3bb92d3fe059b0f509df09cbaf a8138c91c6fcdf3e470fc349d6c05fefec0f005b bcfe9fe81295576839040958c5d1e72d06e36bb8 043d902b92a53a7baafa9c88e42f7db0e3744926)
: > "$file"
for i in "${!names[@]}"; do
  test "$(git hash-object "$HERE/${names[$i]}")" = "${hashes[$i]}"
  printf '%s  %s\n' "${hashes[$i]}" "${names[$i]}" >> "$out/source-blobs.txt"
  cat "$HERE/${names[$i]}" >> "$file"
  printf '\n' >> "$file"
done
cp "$file" "$out/"
(cd "$out"; sha256sum "$(basename "$file")" > SHA256SUMS)
for attempt in {1..30}; do
  if curl -fsS -o /dev/null "$API_URL/rest/v1/user_reports?select=id&limit=1" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY"; then break; fi
  test "$attempt" -lt 30; sleep 1
done
node "$HERE/rehearse-migration.mjs" baseline
# Prove CLI transactional behavior: a deliberately invalid final statement must
# roll back the actual entire candidate, including private schema and policies.
printf '\nselect 1/0;\n' >> "$file"
if supabase migration up --local > "$tmp/expected-failure.log" 2>&1; then echo 'Unexpected success for invalid candidate'; exit 4; fi
grep -qi 'division by zero' "$tmp/expected-failure.log"
test "$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "select to_regnamespace('skatetv_private') is null")" = t
if [[ "$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "select to_regclass('supabase_migrations.schema_migrations') is not null")" == t ]]; then
  test "$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "select count(*) from supabase_migrations.schema_migrations where version='$version'")" = 0
fi
node "$HERE/rehearse-migration.mjs" unchanged
echo 'PASS atomic failed migration; no schema or ledger entry and prior contracts retained'
cp "$out/$(basename "$file")" "$file"
(cd "$out"; sha256sum -c SHA256SUMS)
supabase migration up --local
test "$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "select count(*) from supabase_migrations.schema_migrations where version='$version'")" = 1
supabase migration list --local
node "$HERE/rehearse-migration.mjs" final
# A second migration up must not attempt the non-idempotent schema CREATE again.
supabase migration up --local
test "$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "select count(*) from supabase_migrations.schema_migrations where version='$version'")" = 1
echo "PASS exact generated migration $version recorded once and retry no-op"
