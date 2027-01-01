# Verified mission progression / virtual hunts QA

Disposable PostgreSQL fixture, no network or live credentials. Run from the repository root with a separately installed PGlite 0.3.15 (not an application dependency):

```sh
mkdir -p /tmp/skatequest-mission-pg
npm install --prefix /tmp/skatequest-mission-pg --no-audit --no-fund @electric-sql/pglite@0.3.15
PGLITE_MODULE=/tmp/skatequest-mission-pg/node_modules/@electric-sql/pglite/dist/index.js node scripts/mission-progression/run-pglite.mjs
```

This runs actual PostgreSQL in memory using synthetic records: expected legacy targeted challenge 23503 before the narrow FK correction; regular rotation idempotence, account isolation, daily claim and ledger retry, bonus boundary, streak, separate weekly assignment; far/inaccurate hunt rejection, wrong owner/replay, no discovery XP; private recap counts and year; actual repository submit/judge RPCs with rejected and then approved park proof, ten independent synthetic judges and exact 125 XP; separate skill proof slot ownership/rotation; account deletion cascade. The fixture models only used columns and roles; this is not a full production schema, real Supabase Auth/Storage/PostgREST, native device, or iPhone verification. Those are still acceptance gates. The 19 profile-only live account aggregate and 0 orphaned targeted identities were checked read-only Dec 31; no production data included.

The curated initial public skateparks are verified by official city park pages and exact existing public map record matches. No physical QR markers were placed; no private location data is collected. Do not present the virtual marker as tamper-proof location attestation.
