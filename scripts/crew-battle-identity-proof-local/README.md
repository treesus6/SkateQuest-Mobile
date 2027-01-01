# Crew battle account identity contract — review-only

Dec 27, 2026 connected production read-only metadata and aggregate counts:
- `crew_battles.created_by` references `public.users(id)` ON DELETE SET NULL; `crew_battle_votes.user_id` references the same legacy table ON DELETE CASCADE.
- 17 profile rows, all 17 absent in this legacy identity table. One crew member, also absent. `profiles.id` and `crew_members.user_id` already reference `auth.users(id)`. No battle or vote rows and no orphaned battle actor rows relative to auth.users at the time of check. No user records retrieved or changed.
- Real RPC bodies derive caller identity from `auth.uid()`, and client service uses those RPCs. Existing SELECT RLS, realtime publication, vote uniqueness and private finalizer are present. Cron most recent run success at 22:21 UTC. Actual current production user vote/create attempts have not been performed.
- Proposal changes only the two FK targets to canonical auth identity, retains names and deletion actions. No rows are deleted/rewritten and incompatible rows abort the transaction. No grants, RLS, RPC or publication changes; old client request shapes remain unchanged. Before rollout, recheck legacy/orphan references, test real disposable Auth/PostgREST/Realtime + actual browser/Android, review account deletion and obtain database migration approval.

Node 24 with pinned @electric-sql/pglite 0.6.4 in disposable directory. Set PGLITE_MODULE to an absolute ESM entry if needed.
- BATTLE_RED=create node scripts/crew-battle-identity-proof-local/fixture.mjs — exit 1, SQLSTATE 23503 crew_battles_created_by_fkey.
- BATTLE_RED=vote node scripts/crew-battle-identity-proof-local/fixture.mjs — exit 1, SQLSTATE 23503 crew_battle_votes_user_id_fkey.
- node scripts/crew-battle-identity-proof-local/fixture.mjs — exit 0, exact live RPC bodies on synthetic live-shaped schema, create/read-back, duplicate battle/member guard, cross-account voting/read-back, duplicate vote rejection, direct update denial, anonymous read/execute denial, 500 crew XP once, identity-deletion semantics.
 
Standalone PostgreSQL engine, not an actual device or live Realtime test. Do not run the proposal against production without approval.
