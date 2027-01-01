#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
pointer=/tmp/skq-skatetv-local.pointer
case "${1:?prepare|test|stop}" in
 prepare)
  test ! -e "$pointer";dir="$(mktemp -d -t skq-skatetv-local-XXXXXX)";chmod 700 "$dir";printf '%s\n' "$dir" > "$pointer"
  cd "$dir";supabase init;supabase start > start.log 2>&1
  umask 077;supabase status -o env > local-status.env;source local-status.env
  test "$API_URL" = 'http://127.0.0.1:54321';[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
  psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$ROOT/scripts/skatetv-web-qa/schema.sql" \
   -f "$ROOT/scripts/moderation-proof-local/insert-policy-proposal.sql" \
   -f "$ROOT/scripts/moderation-proof-local/subject-read-policy-proposal.sql" \
   -f "$ROOT/scripts/moderation-proof-local/skatetv-report-proposal.sql" \
   -f "$ROOT/scripts/moderation-proof-local/skatetv-block-proposal.sql" \
   -f "$ROOT/scripts/moderation-proof-local/skatetv-hide-proposal.sql"
  ffmpeg -v error -f lavfi -i testsrc2=s=160x160:r=12 -t 4 -an -c:v libvpx-vp9 "$dir/clip.webm"
  ffmpeg -v error -f lavfi -i testsrc2=s=160x160:r=12 -t 4 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$dir/clip.mov"
  # Identical H.264 elementary stream; only MOV vs MP4 container differs.
  ffmpeg -v error -i "$dir/clip.mov" -map 0:v:0 -c copy -movflags +faststart "$dir/clip.mp4"
  ffprobe -v error -show_entries stream=codec_name,profile,pix_fmt -show_entries format=format_name -of json "$dir/clip.mov"
  ffprobe -v error -show_entries stream=codec_name,profile,pix_fmt -show_entries format=format_name -of json "$dir/clip.mp4"
  test "$(ffmpeg -v error -i "$dir/clip.mov" -map 0:v:0 -c copy -f h264 - | sha256sum)" = "$(ffmpeg -v error -i "$dir/clip.mp4" -map 0:v:0 -c copy -f h264 - | sha256sum)"
  ffmpeg -v error -f lavfi -i color=c=blue:s=32x32 -frames:v 1 -threads 1 "$dir/invalid.jpg";;
 test)
  dir="$(cat "$pointer")";[[ "$dir" == /tmp/skq-skatetv-local-* && -d "$dir" ]];source "$dir/local-status.env"
  export CHECKOUT="$ROOT" FIXTURE_DIR="$dir" API_URL ANON_KEY SERVICE_ROLE_KEY
  test "$API_URL" = 'http://127.0.0.1:54321'
  export EXPO_PUBLIC_SUPABASE_URL="$API_URL" EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" EXPO_PUBLIC_ENV=staging EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_SENTRY_DSN='' EXPO_PUBLIC_POSTHOG_KEY=''
  cd "$ROOT";npm run export:web
  node scripts/skatetv-web-qa/smoke.mjs;;
 stop)
  [[ -e "$pointer" ]] || exit 0;dir="$(cat "$pointer")";[[ "$dir" == /tmp/skq-skatetv-local-* && -d "$dir" ]];(cd "$dir";supabase stop --no-backup >/dev/null 2>&1 || true);rm -rf -- "$dir";rm -- "$pointer";;
 *) exit 2;;
esac

