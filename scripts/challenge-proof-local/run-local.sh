#!/usr/bin/env bash
# Reuse the existing disposable backend workflow; exact QA files from PR #488 d37f7bd31273683aa6a6ee5394c92993eaa73b3b.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$HERE/../challenge-identity-proof-local/run-api-local.sh"
