#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir="$(cat /tmp/skq-proof-android-local.pointer)"
[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]]
source "$dir/local-status.env"
export API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
export CHECKOUT="${GITHUB_WORKSPACE:?}" FIXTURE_STATE="$dir/fixture.json" FIXTURE_VIDEO="$dir/proof.mp4"
export EVIDENCE_DIR=/tmp/skq-proof-android-evidence QA_APK=/tmp/skq-proof-android.apk
mkdir -p "$EVIDENCE_DIR"
cp /tmp/skq-proof-apk.sha256 /tmp/skq-proof-signer.txt /tmp/skq-proof-android-manifest.txt /tmp/skq-proof-package.txt "$EVIDENCE_DIR/"
# Verify stable local key; no real account credentials are logged.
test "$ANON_KEY" = "$(cat "$dir/public-anon-key")"
bash "$HERE/build-hierarchy-probe.sh"
echo '::notice title=Android release changelog QA::Exact #484 canonical and expanded changelog source; separate authenticated readback; no browser UI or production.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo '## Android changelog canonical, structured, error, retry, empty and cold-login QA (synthetic local backend)' >> "$GITHUB_STEP_SUMMARY"; fi
python3 "$HERE/ui.py"
