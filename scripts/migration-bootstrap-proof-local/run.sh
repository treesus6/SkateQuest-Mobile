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
supabase start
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
count=0
while IFS= read -r -d '' migration; do
  name="$(basename "$migration")"
  printf 'BOOTSTRAP APPLY %s\n' "$name"
  if ! psql_local --single-transaction -f - < "$migration"; then
    printf 'BOOTSTRAP FAILED %s after %s successful migrations\n' "$name" "$count"
    exit 1
  fi
  count=$((count + 1))
done < <(find "$CHECKOUT/supabase/migrations" -maxdepth 1 -type f -name '*.sql' -print0 | LC_ALL=C sort -z)
test "$count" -gt 0
printf 'PASS ordered SQL replay: %s migrations on fresh offline Supabase, no seed or remote ledger\n' "$count"
# Catalog validation only. No synthetic or real account data inserted into this proof.
psql_local -At -c "select to_regclass('public.profiles'),to_regclass('public.sessions'),to_regclass('public.xp_reward_ledger');"
