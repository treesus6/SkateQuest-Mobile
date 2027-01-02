#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
dir="$(cat /tmp/skq-proof-android-local.pointer)"; [[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]]
source "$dir/local-status.env"
export CHECKOUT="$ROOT" FIXTURE_STATE="$dir/fixture.json" API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL EVIDENCE_DIR=/tmp/skq-crew-web-evidence
export EXPO_PUBLIC_SUPABASE_URL="$API_URL" EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" EXPO_PUBLIC_ENV=staging EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_SENTRY_DSN='' EXPO_PUBLIC_POSTHOG_KEY=''
test "$API_URL" = 'http://127.0.0.1:54321'
cd "$ROOT"
mkdir -p "$EVIDENCE_DIR"
npm run export:web
node scripts/crew-web-qa/smoke.mjs
