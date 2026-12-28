#!/usr/bin/env bash
# Existing disposable backend runner, targeted diagnostic proof from PR #479 c84823d8f2435b6504290a312f5ed16dd4691d97.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$HERE/../crew-battle-identity-proof-local/run-api-local.sh"
