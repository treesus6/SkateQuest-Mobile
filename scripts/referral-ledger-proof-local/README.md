# Referral ledger preflight (review only)

Dec 27, 2026: read-only live schema introspection found the `referrals` table, RLS participant ALL policy, authenticated INSERT/UPDATE/DELETE, no noninternal referral triggers, unique code, and the current RPC signature `apply_referral_code(p_code text,p_user_id uuid)`. The deployed RPC calls `increment_user_xp` without creating a matching unapplied reward ledger entry; the latter now requires one. The baseline SQL contains the exact live function definitions as of this check (with SQL terminators). No production data or credentials.

Run with Node 24 and pinned @electric-sql/pglite 0.6.4 installed into a temporary directory; set PGLITE_MODULE to its absolute ESM module path if not installed in this repository.

- RED: REFERRAL_RED=1 node scripts/referral-ledger-proof-local/fixture.mjs — exits 1, "No unapplied reward-ledger entry matches this XP increment".
- GREEN: node scripts/referral-ledger-proof-local/fixture.mjs — exits 0, synthetic create/read, redemption, reward totals/ledger, spoofed identity, duplicate claim, forged write and direct mutation protection.

This proposal is deliberately outside migrations. It uses the existing private ledger helper, keeps the deployed RPC arguments/results and reward amounts, preserves participant reads and the observed current client create path. Direct update/delete is no longer allowed by RLS; audit older clients before rollout. Existing records are not altered, and no grant changes are proposed. Existing code-per-claim semantics are preserved; account-wide referral eligibility, malformed legacy records, concurrent reward activity and pending-ledger reconciliation are separate review questions. The fixture is a schema-shaped isolated PostgreSQL engine, not real Supabase Auth or a device test. Do not apply until reviewed and authorized.
