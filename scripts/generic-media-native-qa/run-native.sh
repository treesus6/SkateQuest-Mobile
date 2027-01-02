#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)";dir="$(cat /tmp/skq-proof-android-local.pointer)";[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]];source "$dir/local-status.env"
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY CHECKOUT="${GITHUB_WORKSPACE:?}" FIXTURE_STATE="$dir/fixture.json" FIXTURE_VIDEO="$dir/proof.mp4" EVIDENCE_DIR=/tmp/skq-generic-media-native-evidence QA_APK=/tmp/skq-proof-android.apk
mkdir -p "$EVIDENCE_DIR";cp /tmp/skq-proof-apk.sha256 /tmp/skq-proof-signer.txt /tmp/skq-proof-android-manifest.txt /tmp/skq-proof-badging.txt "$EVIDENCE_DIR/"
bash "$HERE/build-hierarchy-probe.sh"
python3 "$HERE/ui.py"
