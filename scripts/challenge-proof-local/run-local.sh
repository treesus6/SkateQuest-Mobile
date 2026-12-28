#!/usr/bin/env bash
# Existing disposable backend runner, targeted new battle identity test from PR #479 11585777cf6b3a19425a8962700944198e9cb84c.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$HERE/../crew-battle-identity-proof-local/run-api-local.sh"
