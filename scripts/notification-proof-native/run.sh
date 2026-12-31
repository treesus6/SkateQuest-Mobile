#!/usr/bin/env bash
set -euo pipefail
ROOT="${GITHUB_WORKSPACE:?}"
fixture="$ROOT/qa-fixture/scripts/challenge-proof-android"
cp "$ROOT/scripts/notification-proof-native/ui.py" "$fixture/ui.py"
cp "$ROOT/scripts/notification-proof-browser/fixture.mjs" "$fixture/fixture.mjs"
# Preserve the pinned runner's local key and hierarchy gates, but label this
# proof correctly instead of inheriting a different feature's summary.
sed -i 's/Android live skating QA/Android notification QA/;s/Exact #480 Home and Live Check-In; no challenge proof./Exact #482 notification account switch./;s/Android location-free skating QA/Android notification QA/' "$fixture/run-native.sh"
cd "$ROOT/runtime"
GITHUB_WORKSPACE="$PWD" bash "$fixture/run-native.sh"
