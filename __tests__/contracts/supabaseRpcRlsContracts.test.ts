import fs from 'node:fs';
import path from 'node:path';

/**
 * Static Supabase RPC / RLS contracts.
 *
 * These tests parse supabase/migrations/*.sql as plain text (no database, no
 * network) and assert corpus-wide security invariants that the migration
 * history is supposed to maintain. They are deliberately NOT snapshots:
 * adding a new table/function/policy should keep passing as long as it
 * follows the same rules (RLS on, a policy, pinned search_path, no anon
 * write access, ...). Failures list the offending objects so the fix is
 * obvious.
 *
 * Parser notes / known limitations:
 * - Files are processed in filename order, which is Supabase's apply order.
 * - Line comments are intentionally NOT stripped: several base-schema
 *   migrations (2026053107004x-2026053107011x) are flattened onto a single
 *   line, so stripping "-- ..." to end-of-line would erase them entirely.
 *   The trade-off is that commented-out SQL would be counted as live; if
 *   you comment out a CREATE TABLE / GRANT, delete it instead.
 * - Dynamic SQL (DO blocks that loop over pg_proc / pg_policies and
 *   EXECUTE format(...)) is only recognised where a test says so; explicit
 *   statements are the norm in the hardening migrations.
 * - Functions are tracked by name, not full signature, so a brand-new
 *   overload of an existing name is not treated as a brand-new function.
 */

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations');

interface MigrationFile {
  name: string;
  /** Lower-cased SQL; every identifier we compare is lower-case in Postgres. */
  sql: string;
}

const migrations: MigrationFile[] = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter(name => name.endsWith('.sql'))
  .sort()
  .map(name => ({
    name,
    sql: fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8').toLowerCase(),
  }));

function matches(sql: string, regex: RegExp): RegExpMatchArray[] {
  return Array.from(sql.matchAll(regex));
}

/** "public.foo" / "foo" -> { schema, table }; unqualified means public here. */
function qualified(schema: string | undefined, table: string): { schema: string; table: string } {
  return { schema: schema ?? 'public', table };
}

interface FunctionDef {
  file: string;
  schema: string;
  name: string;
  /** Text between CREATE FUNCTION and the AS $body$ / AS '...' marker. */
  header: string;
  securityDefiner: boolean;
  returnsTrigger: boolean;
}

const functionDefs: FunctionDef[] = migrations.flatMap(({ name: file, sql }) =>
  matches(sql, /create\s+(?:or\s+replace\s+)?function\s+(?:"?(\w+)"?\.)?"?(\w+)"?\s*\(/g).map(m => {
    const start = m.index ?? 0;
    const chunk = sql.slice(start, start + 4000);
    const bodyStart = /\bas\s+(\$[a-z_]*\$|')/.exec(chunk);
    const header = bodyStart ? chunk.slice(0, bodyStart.index) : chunk.slice(0, 1200);
    return {
      file,
      schema: m[1] ?? 'public',
      name: m[2],
      header,
      securityDefiner: /\bsecurity\s+definer\b/.test(header),
      returnsTrigger: /\breturns\s+trigger\b/.test(header),
    };
  })
);

const lastDefByName = new Map<string, FunctionDef>();
for (const def of functionDefs) lastDefByName.set(`${def.schema}.${def.name}`, def);

/** Public tables created by the migrations: table -> first file creating it. */
const createdPublicTables = new Map<string, string>();
for (const { name: file, sql } of migrations) {
  for (const m of matches(
    sql,
    /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?(\w+)"?\.)?"?(\w+)"?/g
  )) {
    const { schema, table } = qualified(m[1], m[2]);
    // e.g. supabase_migrations.schema_migrations_backup_* is not app data.
    if (schema === 'public' && !createdPublicTables.has(table)) {
      createdPublicTables.set(table, file);
    }
  }
}

const rlsEnabledTables = new Set<string>();
for (const { sql } of migrations) {
  for (const m of matches(
    sql,
    /alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:"?(\w+)"?\.)?"?(\w+)"?\s+enable\s+row\s+level\s+security/g
  )) {
    const { schema, table } = qualified(m[1], m[2]);
    if (schema === 'public') rlsEnabledTables.add(table);
  }
}

interface PolicyDef {
  file: string;
  schema: string;
  table: string;
  policy: string;
  /** Everything after "ON <table>" up to the terminating semicolon. */
  body: string;
  command: string; // select | insert | update | delete | all
}

const policyDefs: PolicyDef[] = migrations.flatMap(({ name: file, sql }) =>
  matches(sql, /create\s+policy\s+("[^"]+"|\w+)\s+on\s+(?:(\w+)\.)?(\w+)([^;]*);/g).map(m => {
    const body = m[4];
    const command = /\bfor\s+(select|insert|update|delete|all)\b/.exec(body)?.[1] ?? 'all';
    return {
      file,
      schema: m[2] ?? 'public',
      table: m[3],
      policy: m[1].replace(/^"|"$/g, ''),
      body,
      command,
    };
  })
);

interface ExecuteEvent {
  file: string;
  kind: 'grant' | 'revoke';
  /** Schema-qualified, e.g. "public.increment_xp" or "private.award_ledgered_xp". */
  fn: string;
  roles: string[];
}

/** Explicit GRANT/REVOKE EXECUTE|ALL ON FUNCTION ... TO/FROM <roles>, in order. */
const executeEvents: ExecuteEvent[] = migrations.flatMap(({ name: file, sql }) =>
  matches(
    sql,
    /\b(grant|revoke)\s+(?:execute|all(?:\s+privileges)?)\s+on\s+function\s+(?:(\w+)\.)?(\w+)\s*\((?:[^()]|\([^()]*\))*\)\s+(?:to|from)\s+([^;]+);/g
  ).map(m => ({
    file,
    kind: m[1] as 'grant' | 'revoke',
    fn: `${m[2] ?? 'public'}.${m[3]}`,
    roles: m[4].split(',').map(role => role.trim()),
  }))
);

describe('supabase migrations corpus (parser sanity)', () => {
  it('finds a substantial migration history to check', () => {
    // Guards against the parser silently matching nothing (e.g. after a
    // directory move) and every invariant below passing vacuously.
    expect(migrations.length).toBeGreaterThanOrEqual(150);
    expect(createdPublicTables.size).toBeGreaterThanOrEqual(100);
    expect(functionDefs.length).toBeGreaterThanOrEqual(200);
    expect(policyDefs.length).toBeGreaterThanOrEqual(250);
    for (const { sql } of migrations) expect(sql.trim().length).toBeGreaterThan(0);
  });
});

describe('row level security on public tables', () => {
  it('enables RLS on every public table the migrations create', () => {
    const missing = [...createdPublicTables.entries()]
      .filter(([table]) => !rlsEnabledTables.has(table))
      .map(([table, file]) => `${table} (created in ${file})`);
    expect(missing).toEqual([]);
  });

  it('never disables RLS', () => {
    const offenders = migrations
      .filter(({ sql }) => /\bdisable\s+row\s+level\s+security\b/.test(sql))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  it('defines at least one policy for every created public table', () => {
    // RLS with no policy at all is deny-all: safe, but almost always a
    // forgotten policy rather than an intentional server-only table (those
    // still get an explicit policy in this codebase). A policy that is
    // created and later dropped still counts here; dropping the last policy
    // on a table should be a deliberate, reviewed change.
    const tablesWithPolicies = new Set(
      policyDefs.filter(p => p.schema === 'public').map(p => p.table)
    );
    const missing = [...createdPublicTables.entries()]
      .filter(([table]) => !tablesWithPolicies.has(table))
      .map(([table, file]) => `${table} (created in ${file})`);
    expect(missing).toEqual([]);
  });
});

describe('security definer functions pin their search_path', () => {
  // 20260719171345 looped over every existing public function and ran
  // ALTER FUNCTION ... SET search_path = public, pg_temp, so definitions
  // from before it do not need search_path in their own header. Anything
  // defined (or redefined) after it must pin search_path itself, because
  // CREATE OR REPLACE with a fresh header is where the pin gets lost.
  const BLANKET_FIX = '20260719171345_security_fix_function_search_path.sql';

  it('keeps the blanket search_path fix that covers pre-existing functions', () => {
    const blanket = migrations.find(m => m.name === BLANKET_FIX);
    expect(blanket).toBeDefined();
    expect(blanket?.sql).toContain('pg_proc');
    expect(blanket?.sql).toMatch(/alter function %s set search_path/);
  });

  it('sets search_path in the header of every security definer function defined after the blanket fix', () => {
    const offenders = functionDefs
      .filter(def => def.file > BLANKET_FIX && def.securityDefiner)
      .filter(def => !/\bset\s+search_path\b/.test(def.header))
      .map(def => `${def.name} (${def.file})`);
    expect(offenders).toEqual([]);
  });

  it('leaves no security definer function without a pinned search_path, except the one the blanket fix covers', () => {
    const coveredByBlanketFix: Record<string, string> = {
      // Defined 2026-04-29, before the blanket fix, never redefined since,
      // and EXECUTE was revoked from public/anon/authenticated in
      // 20260804173139. Prefer adding SET search_path to its header and
      // deleting this entry over extending the allowlist.
      get_sponsor_stats: 'pre-blanket-fix definition, execute revoked from all client roles',
    };
    const offenders = [...lastDefByName.values()]
      .filter(def => def.securityDefiner && !/\bset\s+search_path\b/.test(def.header))
      .map(def => def.name)
      .filter(name => !(name in coveredByBlanketFix));
    expect(offenders).toEqual([]);
  });

  it('only pins search_path to trusted schemas, with pg_temp last if present', () => {
    const trusted = new Set(['public', 'pg_catalog', 'storage', 'pg_temp']);
    const offenders: string[] = [];
    for (const def of functionDefs) {
      const setting =
        /\bset\s+search_path\s*(?:to|=)\s*([^;]*?)(?=\blanguage\b|\bsecurity\b|\bstable\b|\bimmutable\b|\bvolatile\b|$)/.exec(
          def.header
        );
      if (!setting) continue;
      // '' (empty search_path, fully-qualified names only) yields no tokens.
      const schemas = setting[1].match(/[a-z_][a-z0-9_]*/g) ?? [];
      const untrusted = schemas.filter(schema => !trusted.has(schema));
      const pgTempNotLast = schemas.includes('pg_temp') && schemas[schemas.length - 1] !== 'pg_temp';
      if (untrusted.length > 0 || pgTempNotLast) {
        offenders.push(`${def.name} (${def.file}): search_path = ${schemas.join(', ')}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('RPC execute privileges', () => {
  // The only functions anonymous callers may execute. Each must stay
  // read-only (STABLE); anything that writes belongs behind auth, with
  // EXECUTE revoked from public/anon and granted to authenticated.
  const ANON_EXECUTABLE: Record<string, string> = {
    get_nearby_spots: 'public spot discovery for signed-out map browsing',
    get_spot_discovery: 'aggregate spot activity counts, security invoker',
    get_partner_referral_stats: 'aggregate click counts for an active partner',
  };

  it('never grants function execution to the public pseudo-role', () => {
    // PUBLIC is inherited by anon and authenticated alike; granting to it
    // silently undoes every REVOKE ... FROM anon in the history.
    const offenders = executeEvents
      .filter(event => event.kind === 'grant' && event.roles.includes('public'))
      .map(event => `${event.fn} (${event.file})`);
    expect(offenders).toEqual([]);
  });

  it('ends with anon able to execute only the allowlisted read-only RPCs', () => {
    // Replay explicit grant/revoke events in apply order; the last event
    // mentioning anon for a function is its explicit anon state.
    const anonGranted = new Map<string, boolean>();
    for (const event of executeEvents) {
      if (event.roles.includes('anon')) anonGranted.set(event.fn, event.kind === 'grant');
    }
    const offenders = [...anonGranted.entries()]
      .filter(([, granted]) => granted)
      .map(([fn]) => fn)
      .filter(fn => !(fn.replace(/^public\./, '') in ANON_EXECUTABLE));
    expect(offenders).toEqual([]);

    for (const fn of Object.keys(ANON_EXECUTABLE)) {
      const def = lastDefByName.get(`public.${fn}`);
      expect(def).toBeDefined();
      expect(def?.header).toMatch(/\bstable\b|\bimmutable\b/);
    }
  });

  it('revokes public/anon execute for every new security definer RPC since the 2026-08 lockdown', () => {
    // Postgres grants EXECUTE to PUBLIC by default on CREATE FUNCTION, so a
    // new security definer RPC is anon-callable until explicitly revoked.
    // CREATE OR REPLACE of an existing name keeps its ACLs, so only
    // first appearances are checked; trigger functions are excluded
    // because PostgREST cannot call them as RPCs.
    const revokedFromClientRoles = new Set(
      executeEvents
        .filter(
          event =>
            event.kind === 'revoke' &&
            (event.roles.includes('public') || event.roles.includes('anon'))
        )
        .map(event => event.fn)
    );

    const seen = new Set<string>();
    const offenders: string[] = [];
    for (const def of functionDefs) {
      const qualifiedName = `${def.schema}.${def.name}`;
      const isNew = !seen.has(qualifiedName);
      seen.add(qualifiedName);
      if (!isNew || def.file < '20260804') continue;
      if (!def.securityDefiner || def.returnsTrigger) continue;
      if (def.name in ANON_EXECUTABLE) continue;
      if (!revokedFromClientRoles.has(qualifiedName)) {
        offenders.push(`${qualifiedName} (first defined in ${def.file})`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('table privileges and write policies', () => {
  it('never grants write privileges on a table or view to anon/public', () => {
    const offenders: string[] = [];
    for (const { name: file, sql } of migrations) {
      for (const m of matches(
        sql,
        /\bgrant\s+([^;]+?)\s+on\s+(?:table\s+)?(?:public\.)?(\w+)\s+to\s+([^;]+);/g
      )) {
        const privileges = m[1];
        const roles = m[3].split(',').map(role => role.trim());
        const writes = /\b(all|insert|update|delete|truncate)\b/.test(privileges);
        if (writes && (roles.includes('anon') || roles.includes('public'))) {
          offenders.push(`${m[2]}: grant ${privileges.trim()} to ${m[3].trim()} (${file})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('adds no always-true write policies since the 2026-07 policy fix', () => {
    // 20260719171406 replaced the known USING(true)/WITH CHECK(true) write
    // policies with owner-scoped ones. A few legacy always-true policies
    // from the flattened base schema predate it; this guards against new
    // ones rather than pretending the old ones are gone.
    const POLICY_FIX = '20260719171406_security_fix_always_true_write_policies.sql';
    const offenders = policyDefs
      .filter(p => p.file >= POLICY_FIX && p.command !== 'select')
      .filter(p => /\b(?:using|with\s+check)\s*\(\s*true\s*\)/.test(p.body))
      .map(p => `${p.table}.${p.policy} (${p.file})`);
    expect(offenders).toEqual([]);
  });
});

describe('views and storage policies', () => {
  it('defines views as security_invoker, except two legacy aggregate views', () => {
    // A plain view runs with the owner's rights and bypasses RLS on the
    // underlying tables; security_invoker makes the caller's policies apply.
    const legacyViews: Record<string, string> = {
      city_war_stats: 'legacy aggregate counts only; add security_invoker and delete this entry',
      crew_leaderboard: 'legacy aggregate counts only; add security_invoker and delete this entry',
      charity_stats:
        'single-row aggregate over profiles/xp_donations, authenticated-only grant; owner-rights so totals include private profiles (502)',
    };
    const lastViewDef = new Map<string, { file: string; invoker: boolean }>();
    for (const { name: file, sql } of migrations) {
      for (const m of matches(
        sql,
        /create\s+(?:or\s+replace\s+)?view\s+(?:"?(\w+)"?\.)?"?(\w+)"?([^;]{0,300})/g
      )) {
        const { schema, table } = qualified(m[1], m[2]);
        if (schema !== 'public') continue;
        lastViewDef.set(table, { file, invoker: /security_invoker\s*=\s*(?:true|on)\b/.test(m[3]) });
      }
    }
    expect(lastViewDef.size).toBeGreaterThanOrEqual(5);
    const offenders = [...lastViewDef.entries()]
      .filter(([view, def]) => !def.invoker && !(view in legacyViews))
      .map(([view, def]) => `${view} (last defined in ${def.file})`);
    expect(offenders).toEqual([]);
  });

  it('scopes every storage.objects policy to a bucket', () => {
    const offenders = policyDefs
      .filter(p => p.schema === 'storage' && p.table === 'objects')
      .filter(p => !/\bbucket_id\b/.test(p.body))
      .map(p => `${p.policy} (${p.file})`);
    expect(offenders).toEqual([]);
  });

  it('owner-scopes storage.objects write policies since the 2026-07 storage fix', () => {
    const STORAGE_FIX = '20260719171416_security_fix_storage_object_policies.sql';
    const offenders = policyDefs
      .filter(
        p =>
          p.schema === 'storage' &&
          p.table === 'objects' &&
          p.file >= STORAGE_FIX &&
          p.command !== 'select'
      )
      .filter(p => !/\bauth\.uid\(\)/.test(p.body))
      .map(p => `${p.policy} (${p.file})`);
    expect(offenders).toEqual([]);
  });
});
