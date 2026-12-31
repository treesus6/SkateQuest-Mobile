# Local notification contract smoke

No production connections, keys or user data. The disposable local stack receives synthetic Auth accounts and rows. The notifications schema and relevant policy/ACL metadata were inspected read-only from the live database; profiles is a deliberately minimal foreign-key projection, and no production profile rows are copied.

Run from repo root with locked npm dependencies, Supabase CLI 2.79.0, Docker, psql, curl:

    npm ci --ignore-scripts --no-audit --no-fund
    bash scripts/notification-proof-local/run-local.sh

The script creates/cleans a fresh Supabase stack (never links); only loopback URLs accepted. It exercises the actual compiled notificationsService with real GoTrue auth and PostgREST and checks false/null/true, owner-only single mark, mark all, sign-out + fresh login persistence, other-account and unauthenticated write denial (bulk zero-row update does not expose/modify hidden rows).

Optional PostgreSQL-only preflight uses installed PGlite 0.6.4:

    PGLITE_MODULE=/absolute/path/to/pglite/dist/index.js node scripts/notification-proof-local/sql-preflight.mjs

Preflight emulates claims via SQL roles rather than GoTrue. It is not equivalent to the real API smoke or device QA. Android verification is separate.
