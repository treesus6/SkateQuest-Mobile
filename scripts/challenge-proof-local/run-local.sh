#!/usr/bin/env bash
# Existing disposable backend runner, Crews role/owner PR #481 a81d620626a2337f8f1d061dd95c6b5025b2d555.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo '::notice title=Crews role and owner QA::Disposable real Auth/PostgREST; not Challenge upload.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then printf '## Crews — role and ownership integrity QA\nPR #481; source `%s`. No production writes.\n' 'a81d620626a2337f8f1d061dd95c6b5025b2d555' >> "$GITHUB_STEP_SUMMARY"; fi
if bash "$HERE/../crew-owner-proof-local/run-api-local.sh"; then
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: PASS — see exact job logs.' >> "$GITHUB_STEP_SUMMARY"; fi
else
  code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: FAIL — release gate remains open.' >> "$GITHUB_STEP_SUMMARY"; fi
  exit "$code"
fi
