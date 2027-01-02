#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
dir="$(mktemp -d -t skq-generic-media-XXXXXX)"
chmod 700 "$dir"
cleanup(){ (cd "$dir"; supabase stop --no-backup >/dev/null 2>&1 || true); rm -rf -- "$dir"; }
trap cleanup EXIT
cd "$dir"
supabase init
# Only a new disposable local stack; never use linked/remote Supabase.
supabase start > start.log 2>&1
umask 077
supabase status -o env > local-status.env
source local-status.env
test "$API_URL" = 'http://127.0.0.1:54321'
[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$ROOT/scripts/generic-media-qa/schema.sql"
ffmpeg -v error -f lavfi -i testsrc2=s=160x160:r=12 -t 3 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$dir/small.mp4"
# A genuine MP4 with a valid trailing free atom, just over the app guard.
python3 - "$dir" <<'PY'
import pathlib,struct,sys
p=pathlib.Path(sys.argv[1])
f=(p/'small.mp4').read_bytes()
n=50_000_001-len(f)
assert n>8
with (p/'large.mp4').open('wb') as out:
    out.write(f);out.write(struct.pack('>I4s',n,b'free'));out.truncate(50_000_001)
PY
ffprobe -v error -show_entries stream=codec_name "$dir/large.mp4" | grep -q h264
export CHECKOUT="$ROOT" FIXTURE_DIR="$dir" API_URL ANON_KEY SERVICE_ROLE_KEY
export EXPO_PUBLIC_SUPABASE_URL="$API_URL" EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" EXPO_PUBLIC_ENV=staging EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_SENTRY_DSN='' EXPO_PUBLIC_POSTHOG_KEY=''
cd "$ROOT"
npm run export:web
node scripts/generic-media-qa/smoke.mjs
