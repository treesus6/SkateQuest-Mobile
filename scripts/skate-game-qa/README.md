# S.K.A.T.E. regression

Run in memory from the repository root.

```sh
npm install --prefix /tmp/skatequest-mission-pg --no-audit --no-fund @electric-sql/pglite@0.3.15
PGLITE_MODULE=/tmp/skatequest-mission-pg/node_modules/@electric-sql/pglite/dist/index.js node scripts/skate-game-qa/run.mjs
npx jest --runInBand --runTestsByPath __tests__/lib/skateGameService.test.ts
```

The harness uses synthetic identities and the repository's actual game RPCs, profile foreign keys, grants and game visibility policy. Missing base table definitions are modeled. Turn history reads in the fixture verify writes only. Real turn visibility policies, media storage, Supabase sessions, concurrent requests and devices still need staging tests. A reversed direct insert models the database state after two simultaneous checks. This does not establish whether the live schema already has a unique index.

Keep draft.sql outside automatic migrations until review. Check staging for equivalent constraints, active pair duplicates, schema compatibility and index creation lock duration. Duplicate active pairs abort the migration. Resolve any existing conflicts with the owner. Test the migration on staging before enabling EXPO_PUBLIC_SKATE_TURN_V2=true in a new client build. Legacy clients retain v1 behavior including retry risk. Disable the flag and retire v2 clients before applying rollback.sql.
