#!/usr/bin/env bash
# Disposable hosted runner only. No project link, external DB URL, credentials or seed.
# SQL replay uses psql, not the Supabase CLI ledger; never claim remote migration readiness.
set -euo pipefail
: "${CHECKOUT:?CHECKOUT must point to the checkout}"
test -d "$CHECKOUT/supabase/migrations"
test "${GITHUB_ACTIONS:-}" = true
tmp="$(mktemp -d -t skq-migration-bootstrap-XXXXXX)"
cleanup() {
  (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true)
  rm -rf -- "$tmp"
}
trap cleanup EXIT
cd "$tmp"
supabase init
test ! -e supabase/.temp/project-ref
# Avoid printing ephemeral local keys into public CI logs.
if ! supabase start > "$tmp/start.log" 2>&1; then
  echo 'Stock local Supabase startup failed before migration replay'; exit 2
fi
# Use only the single freshly started local Supabase database, no host DB access.
mapfile -t dbs < <(docker ps --filter 'name=^/supabase_db_' --format '{{.ID}}')
test "${#dbs[@]}" = 1
db="${dbs[0]}"
# No host IPC/socket or privileged container. Disconnect every network before any
# repository SQL runs, so even an old cron/net migration cannot contact a service.
test "$(docker inspect --format '{{.HostConfig.Privileged}}' "$db")" = false
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$db")" != host
if docker inspect --format '{{range .Mounts}}{{println .Source .Destination}}{{end}}' "$db" | grep -E 'docker\.sock|/var/run/containerd'; then
  echo 'Refusing DB with host container socket'; exit 2
fi
mapfile -t networks < <(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$db")
for network in "${networks[@]}"; do
  if [[ -n "$network" ]]; then docker network disconnect -f "$network" "$db"; fi
done
test "$(docker inspect --format '{{len .NetworkSettings.Networks}}' "$db")" = 0
docker exec "$db" sh -ec 'test -z "$(awk '\''NR>1 && $2=="00000000" {print}'\'' /proc/net/route)"'
echo 'PASS isolated disposable Supabase DB has no attached Docker network or IPv4 default route'
psql_local() {
  docker exec -i -e PGPASSWORD=postgres "$db" psql -X -h 127.0.0.1 -U postgres -d postgres --set=ON_ERROR_STOP=1 "$@"
}
# Confirm stock local auth/storage schemas exist, and no repository migration already ran.
psql_local -At -c "select to_regclass('auth.users'),to_regclass('storage.objects');"
test "$(psql_local -At -c "select to_regclass('public.profiles') is null")" = t
mode="${BOOTSTRAP_MODE:-stock}"
case "$mode" in
  stock) echo 'Stock initial schema, no historical baseline';;
  historical)
    echo 'HISTORICAL BASELINE e311e8bb3047ef3eeb48b206577fbb334ce17cd2 (disposable only)'
    baseline="$CHECKOUT/scripts/migration-bootstrap-proof-local/historical-2025-schema.sql"
    test "$(git hash-object "$baseline")" = a146223727bcddaae73f2345593d98fa21b828d4
    if ! psql_local --single-transaction -f - < "$baseline"; then
      echo 'HISTORICAL BASELINE FAILED before repository migration replay'; exit 1
    fi
    test "$(psql_local -At -c "select to_regclass('public.skate_spots') is not null")" = t
    test "$(psql_local -At -c "select count(*) from public.skate_spots")" = 0
    echo 'PASS exact historical baseline creates skate_spots; no spot rows'
    # Prove the flattened timestamp aliases are actually comments, not equivalent executable SQL.
    test "$(git hash-object "$CHECKOUT/supabase/migrations/20260531070045_001_add_sponsor_fields.sql")" = b15c90bd911518f062e22f27ac25b59698357b05
    test "$(git hash-object "$CHECKOUT/supabase/migrations/20260531070049_002_create_nearby_spots_function.sql")" = 74393f1a3cc736cc114b3471f9f0f5827b059475
    no_sponsor="select count(*) from information_schema.columns where table_schema='public' and table_name='skate_spots' and column_name in ('sponsor_name','sponsor_url','sponsor_logo_url')"
    no_nearby="select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='get_nearby_spots'"
    test "$(psql_local -At -c "$no_sponsor" </dev/null)" = 0
    test "$(psql_local -At -c "$no_nearby" </dev/null)" = 0
    for alias in 20260531070045_001_add_sponsor_fields.sql 20260531070049_002_create_nearby_spots_function.sql; do
      echo "ALIAS PROBE $alias"
      psql_local --single-transaction -f - < "$CHECKOUT/supabase/migrations/$alias"
    done
    test "$(psql_local -At -c "$no_sponsor" </dev/null)" = 0
    test "$(psql_local -At -c "$no_nearby" </dev/null)" = 0
    echo 'PASS exact flattened aliases execute no sponsor DDL or nearby RPC creation'
    ;;
  *) echo 'Unknown bootstrap mode'; exit 2;;
esac
# Materialize the entire tracked migration list before invoking any docker exec.
# A psql -c inside a piped read loop can consume the remaining NUL-delimited input.
mapfile -d '' -t migrations < <(find "$CHECKOUT/supabase/migrations" -maxdepth 1 -type f -name '*.sql' -print0 | LC_ALL=C sort -z)
tracked_count="$(git -C "$CHECKOUT" ls-files 'supabase/migrations/*.sql' | wc -l | tr -d ' ')"
test "${#migrations[@]}" = "$tracked_count"
test "$tracked_count" -gt 2
printf 'BOOTSTRAP INVENTORY %s tracked migrations\n' "$tracked_count"
count=0
for migration in "${migrations[@]}"; do
  name="$(basename "$migration")"
  printf 'BOOTSTRAP APPLY %s\n' "$name"
  if ! psql_local --single-transaction -f - < "$migration"; then
    printf 'BOOTSTRAP FAILED %s after %s successful migrations\n' "$name" "$count"
    exit 1
  fi
  count=$((count + 1))
  if [[ "$mode" = historical && "$name" = 001_add_sponsor_fields.sql ]]; then
    test "$(psql_local -At -c "$no_sponsor" </dev/null)" = 3
    echo 'PASS original 001 applies all three sponsor columns to historical table'
  fi
  if [[ "$mode" = historical && "$name" = 002_create_nearby_spots_function.sql ]]; then
    # A PL/pgSQL definition can install successfully but fail when its query is planned.
    # Call with an empty table and the exact integer overload; do not add fake columns.
    echo 'HISTORICAL INVOCATION original 002 get_nearby_spots'
    if ! psql_local -At -c 'select count(*) from public.get_nearby_spots(45.0::double precision,-122.0::double precision,50000::integer)' </dev/null; then
      echo 'HISTORICAL INVOCATION FAILED original 002; schema evolution is unresolved'
      exit 1
    fi
  fi
done
test "$count" = "$tracked_count"
printf 'PASS ordered SQL replay: %s migrations on fresh offline Supabase, no seed or remote ledger\n' "$count"
# Catalog validation only. No synthetic or real account data inserted into this proof.
psql_local -At -c "select to_regclass('public.profiles'),to_regclass('public.sessions'),to_regclass('public.xp_reward_ledger');"
