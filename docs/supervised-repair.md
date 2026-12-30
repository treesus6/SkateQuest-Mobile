# Supervised repair and verification

## Roles and scope

The orchestrator plans and identifies file ownership; developer, database and build guardian implement bounded changes; QA tests; security independently reviews. Existing Gemini/Codex pair review and AGENTS.md remain authoritative. One issue per branch/PR. Do not run agents on overlapping files concurrently. No automatic merges, releases, production writes or signer changes.

## Repair intake and execution

1. The existing quality gate detects CI failures. Open a repair issue with the issue form for application errors, attaching a redacted Sentry link, platform/build, reproduction and acceptance criteria. Sentry automatic issue delivery is not configured by this change.
2. Review the scope and approve the manual Supervised repair assignment workflow on main with issue number, specialist and approval checkbox. It assigns the issue to Copilot with the repository agent profile, never merges. The workflow requires Copilot cloud-agent access and a repository-scoped user token stored as SKATEQUEST_REPAIR_AGENT_TOKEN. Use the minimum permissions required by GitHub's documented issue-assignment API; restrict to this repository. If unavailable, assign Copilot manually through the issue UI. Do not paste tokens into issues or chat. See https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/use-cloud-agent-via-the-api .
3. Review the resulting PR and Gemini/Codex handoff, run the full quality gate and functional tests, then obtain owner approval before merging/releasing. Failed or unavailable reviewer/CI evidence is not a pass.

## Verification tiers

- Jest contract tests: auth, Add Spot, GPS, maps, sessions, quests, crews, referral persistence/error handling. These mock services/native modules; they are not live verification.
- Current-source signed APK: existing EAS local preview and emulator workflow, preserving signer and proving the artifact commit. Its startup evidence does not establish GPS, auth, camera or persistence.
- Staging backend smoke: use the manual staging workflow with a dedicated QA project and seeded test account; never use production accounts or service-role keys. Checks authenticated referral read and an actual expected fixture row. No business-data mutations. This is not an RLS isolation or write test.
- Physical-device checklist: sign in, add a GPS/manual spot with photo, restart and read back on second device, rate/comment and check quest progress, join/leave crew and session, generate/redeem referral with disposable staging accounts. Verify denied actions, failed network, no fake success and no private data in screenshots. Record exact version/commit, date and outcome for each. Do not mark untested flows passed.

## Release gate

Issue #37 remains source of truth. A cancelled, skipped, missing or stale run is not a passing result. Do not infer app-store deployment from a Git commit or passing web export. A live integration test or native build that requires missing credentials stays explicitly blocked.
