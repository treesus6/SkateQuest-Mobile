#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
phase="${1:?init|seed|stop required}"
pointer=/tmp/skq-proof-android-local.pointer
case "$phase" in
 init)
  test ! -e "$pointer";dir="$(mktemp -d -t skq-proof-android-local-XXXXXX)";chmod 700 "$dir";printf '%s\n' "$dir" > "$pointer"
  cd "$dir";supabase init;supabase start > start.log 2>&1;umask 077;supabase status -o env > local-status.env;source local-status.env
  test "$API_URL" = 'http://127.0.0.1:54321';printf '%s' "$ANON_KEY" > public-anon-key;supabase stop --no-backup > stop.log 2>&1;;
 seed)
  dir="$(cat "$pointer")";[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]];cd "$dir";supabase start > start.log 2>&1
  umask 077;supabase status -o env > local-status.env;source local-status.env;export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY CHECKOUT="$ROOT" FIXTURE_STATE="$dir/fixture.json" FIXTURE_VIDEO="$dir/proof.mp4"
  test "$API_URL" = 'http://127.0.0.1:54321';test "$ANON_KEY" = "$(cat public-anon-key)";[[ "$DB_URL" == *'127.0.0.1:54322/'* ]]
  psql "$DB_URL" -X --set=ON_ERROR_STOP=1 --single-transaction -f "$ROOT/scripts/generic-media-qa/schema.sql"
  ffmpeg -v error -f lavfi -i testsrc2=s=160x160:r=12 -t 4 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$FIXTURE_VIDEO"
  python3 - "$FIXTURE_VIDEO" <<'PY'
import pathlib,struct,sys
small=pathlib.Path(sys.argv[1])
data=small.read_bytes()
remaining=50_000_001-len(data)
assert remaining>8
with small.with_name('large.mp4').open('wb') as out:
    out.write(data);out.write(struct.pack('>I4s',remaining,b'free'));out.truncate(50_000_001)
PY
  ffprobe -v error -show_entries stream=codec_name "$dir/large.mp4" | grep -q h264
  node "$ROOT/scripts/generic-media-native-qa/fixture.mjs" seed;;
 stop)
  [[ -e "$pointer" ]] || exit 0;dir="$(cat "$pointer")";[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]];(cd "$dir";supabase stop --no-backup >/dev/null 2>&1 || true);rm -rf -- "$dir"; rm -- "$pointer";;
 *) exit 2;;
esac

