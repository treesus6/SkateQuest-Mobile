#!/usr/bin/env bash
# Existing QA-only runner: invoke the exact #480 disposable proof.
set -euo pipefail
exec bash "$CHECKOUT/scripts/presence-proof-local/run-api-local.sh"
