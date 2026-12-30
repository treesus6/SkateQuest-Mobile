#!/usr/bin/env bash
# Local-only, disposable, synthetic Auth and PostgREST; never link a project.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export CHECKOUT="${CHECKOUT:-$(pwd)}"
test -f "$CHECKOUT/package.json"
for bin in supabase docker psql node; do command -v "$bin" >/dev/null; done
docker info >/dev/null 2>&1
tmp="$(mktemp -d -t skq-changelog-api-XXXXXX)"
cleanup(){ (cd "$tmp"; supabase stop --no-backup >/dev/null 2>&1 || true); rm -rf -- "$tmp"; }
trap cleanup EXIT
cd "$tmp"
supabase init
supabase start
umask 077
supabase status -o env > local-status.env
source local-status.env
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
node "$HERE/api-smoke.mjs"
