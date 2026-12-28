#!/usr/bin/env bash
# Existing disposable backend runner, Crew Battles PR #479 c981474bfb7046e2dd59b0a45b11e36ffa7fd2f1.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo '::notice title=Crew Battles QA::Disposable real Auth/PostgREST/Realtime; not Challenge upload.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf '## Crew Battles – real disposable Supabase QA\nPR #479; source `%s`. No production writes.\n' 'c981474bfb7046e2dd59b0a45b11e36ffa7fd2f1' >> "$GITHUB_STEP_SUMMARY"
fi
if bash "$HERE/../crew-battle-identity-proof-local/run-api-local.sh"; then
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: PASS — see exact job logs for verified cases.' >> "$GITHUB_STEP_SUMMARY"; fi
else
  code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo 'Result: FAIL — see exact job logs; release gate remains open.' >> "$GITHUB_STEP_SUMMARY"; fi
  exit "$code"
fi
