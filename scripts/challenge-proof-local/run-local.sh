#!/usr/bin/env bash
# Existing disposable backend runner, Seasonal PR #487 6c62131fcafd63e402125bcebaadb3ec3b777a0b.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo '::notice title=Seasonal reward QA::Disposable real Auth/PostgREST; not Challenge upload.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then printf '## Seasonal events — reward ledger QA\nPR #487; source `%s`. No production writes.\n' '6c62131fcafd63e402125bcebaadb3ec3b777a0b' >> "$GITHUB_STEP_SUMMARY"; fi
if bash "$HERE/../seasonal-ledger-proof-local/run-api-local.sh"; then
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: PASS — see exact job logs.' >> "$GITHUB_STEP_SUMMARY"; fi
else
  code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: FAIL — release gate remains open.' >> "$GITHUB_STEP_SUMMARY"; fi
  exit "$code"
fi
