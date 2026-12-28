#!/usr/bin/env bash
# Existing disposable backend runner, Moderation PR #485 f7bc7c37286557d4d0c88154046f7fb2d3cddea8.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo '::notice title=Moderation report QA::Disposable real Auth/PostgREST; not Challenge upload.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then printf '## Moderation — report authorization QA\nPR #485; source `%s`. No production writes.\n' 'f7bc7c37286557d4d0c88154046f7fb2d3cddea8' >> "$GITHUB_STEP_SUMMARY"; fi
if bash "$HERE/../moderation-proof-local/run-api-local.sh"; then
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: PASS — see exact job logs.' >> "$GITHUB_STEP_SUMMARY"; fi
else
  code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: FAIL — release gate remains open.' >> "$GITHUB_STEP_SUMMARY"; fi
  exit "$code"
fi
