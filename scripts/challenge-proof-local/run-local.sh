#!/usr/bin/env bash
# Existing disposable backend runner, Referral PR #466 801b2cd169fcca45996e39f959509b2e7563c9b8.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo '::notice title=Referral ledger QA::Disposable real Auth/PostgREST; not Challenge upload.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then printf '## Referrals — reward ledger and redemption QA\nPR #466; source `%s`. No production writes.\n' '801b2cd169fcca45996e39f959509b2e7563c9b8' >> "$GITHUB_STEP_SUMMARY"; fi
if bash "$HERE/../referral-ledger-proof-local/run-api-local.sh"; then
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: PASS — see exact job logs.' >> "$GITHUB_STEP_SUMMARY"; fi
else
  code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: FAIL — release gate remains open.' >> "$GITHUB_STEP_SUMMARY"; fi
  exit "$code"
fi
