#!/usr/bin/env bash
# Existing QA-only disposable runner; no production connections.
set -euo pipefail
exec bash "$CHECKOUT/scripts/moderation-proof-local/run-api-local.sh"
