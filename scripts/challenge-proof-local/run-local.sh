#!/usr/bin/env bash
# Existing disposable backend runner, targeted new presence test from PR #480 d49a67214660fe6bbaf96bcdcf3b6b171ab68d2c.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$HERE/../presence-proof-local/run-api-local.sh"
