# Verified mission progression implementation plan

**Goal:** A durable skill-based board with rotating daily/weekly missions, bounded bonus rounds, and later explicit verified freestyle/line challenge proof.

**Architecture:** PostgreSQL private catalog and per-player immutable assignments; auth-scoped RPC board and claim methods. Existing session, challenge/bingo proof, and XP ledger remain authoritative. Shared React Native screen serves native and web.

**Spec:** `docs/superpowers/specs/2026-12-31-mission-progression-design.md`

## Tasks
- [ ] SQL fixture first: anonymous denied, direct writes denied, same day assignment stable, each player sees only their own missions, invalid claim denied, genuine session seconds counted once, only three completed daily goals unlock two bonus missions, bonus-window evidence does not predate unlock, retries return zero extra XP, weekly boundaries independent. Use disposable Postgres and exact reward helper. No production changes.
- [ ] Add private `progression_catalog` and `progression_assignments`, private `progression_progress` and `ensure_progression_board`, public `get_mission_progression()` and `claim_progression_mission(uuid)`. Return server day/week/streak and mission DTOs. Rotation deterministic with recent-repeat avoidance, slot uniqueness and per-user lock. Add catalog for session minutes/count/days, unique spots, completed route, verified tricks/variety and shared crew session days. Use real distinct proof URLs and explicit verified trick identities. Verify with SQL fixtures, then real disposable Auth/REST concurrent calls.
- [ ] Add `lib/missionProgressionService.ts` with validated RPC results and error handling. Shared `DailyQuestsVerifiedScreen.tsx` renders board stages, server progress, claim, retry and navigation while keeping legacy quests. Test mobile/web components and service errors; refresh after claim/restart/account switch and show no success on RPC failure.
- [ ] Extend actual challenge board with rotating proof challenges for named tricks, manual, continuous combo line, stance and crew participation, using owned uploads and explicit judge criteria; avoid one global winner blocking another player's mission. Test approved/rejected proof and account isolation, duplicate/expired claim, signed Android and web including Safari. Do not count generic proof toward named line/stance/manual duration.
- [ ] Run focused tests, full type/lint/Jest/export, exact-head CI/CodeQL and safe disposable backend tests; verify against connected backend and signed Android and real iPhone Safari when available. Keep draft if any verification or release gate remains, report exact blockers. Reconcile main before merge; preserve signed v55, no public rollout without approval.
