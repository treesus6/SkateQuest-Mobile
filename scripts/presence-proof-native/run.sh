#!/usr/bin/env bash
set -euo pipefail
ROOT="${GITHUB_WORKSPACE:?}"
fixture="$ROOT/qa-fixture/scripts/challenge-proof-android"
# Use the known native runner and fixture; only its UI test is extended.
cp "$ROOT/scripts/presence-proof-native/ui.py" "$fixture/ui.py"
cd "$ROOT/runtime"
GITHUB_WORKSPACE="$PWD" bash "$fixture/run-native.sh"
