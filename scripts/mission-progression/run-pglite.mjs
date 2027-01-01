// Runs real PostgreSQL in memory via a caller-provided, separately installed PGlite package.
// Never connects to Supabase. PGLITE_MODULE must be an absolute module entry point.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(path.dirname(dir));
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = new PGlite();
const read = async f => fs.readFile(path.join(root, f), 'utf8');
try {
  await db.exec(await read('scripts/mission-progression/fixture.sql'));
  try {
    await db.exec(
      "insert into public.challenges(challenger_id,trick) values('00000000-0000-0000-0000-000000000001','Synthetic')"
    );
    throw new Error('Expected legacy FK failure');
  } catch (e) {
    if (e.code !== '23503') throw e;
    console.log('Expected legacy targeted challenge FK failure.');
  }
  const identity = (await fs.readdir(path.join(root, 'supabase/migrations'))).find(f =>
    f.endsWith('_targeted_challenge_auth_ownership.sql')
  );
  await db.exec(await read('supabase/migrations/' + identity));
  await db.exec(
    await read('supabase/migrations/20260819053444_require_ledger_for_all_xp_increases.sql')
  );
  const helper = await read(
    'supabase/migrations/20260819051813_harden_and_ledger_bounty_rewards.sql'
  );
  await db.exec(
    helper.slice(
      0,
      helper.indexOf('grant execute on function private.award_ledgered_xp') +
        'grant execute on function private.award_ledgered_xp(uuid,text,text,integer) to service_role;'
          .length
    ) + '\ncommit;'
  );
  const migration = (await fs.readdir(path.join(root, 'supabase/migrations'))).find(f =>
    f.endsWith('_verified_mission_progression.sql')
  );
  await db.exec(await read('supabase/migrations/' + migration));
  await db.exec(await read('scripts/mission-progression/regression.sql'));
  console.log('Mission progression PostgreSQL regression passed.');
  const hunt = (await fs.readdir(path.join(root, 'supabase/migrations'))).find(f =>
    f.endsWith('_virtual_spot_hunts.sql')
  );
  await db.exec(await read('supabase/migrations/' + hunt));
  await db.exec(await read('scripts/mission-progression/hunt-regression.sql'));
  console.log('Virtual spot hunt PostgreSQL regression passed.');
  const passport = (await fs.readdir(path.join(root, 'supabase/migrations'))).find(f =>
    f.endsWith('_private_skate_passport_recap.sql')
  );
  await db.exec(await read('supabase/migrations/' + passport));
  await db.exec(await read('scripts/mission-progression/passport-regression.sql'));
  console.log('Private skate passport PostgreSQL regression passed.');
  const submit = await read(
    'supabase/migrations/20260818152900_reconcile_verified_judges_booth.sql'
  );
  const start = submit.indexOf('create or replace function public.submit_challenge_proof(');
  const end = submit.indexOf('create or replace function public.submit_bounty_claim(', start);
  await db.exec(submit.slice(start, end));
  const judgeHelper = await read(
    'supabase/migrations/20260819052224_ledger_all_judges_booth_rewards.sql'
  );
  await db.exec(judgeHelper.slice(0, judgeHelper.indexOf('drop policy if exists')) + 'commit;');
  await db.exec(
    await read('supabase/migrations/20261206145311_repair_challenge_judge_proof_schema.sql')
  );
  await db.exec(await read('scripts/mission-progression/hunt-proof-regression.sql'));
  console.log('Park challenge real submit/judge PostgreSQL regression passed.');
  const skill = (await fs.readdir(path.join(root, 'supabase/migrations'))).find(f =>
    f.endsWith('_rotating_skill_proof_challenges.sql')
  );
  await db.exec(await read('supabase/migrations/' + skill));
  await db.exec(await read('scripts/mission-progression/skill-proof-regression.sql'));
  console.log('Rotating trick proof PostgreSQL regression passed.');
  await db.exec("delete from auth.users where id='00000000-0000-0000-0000-000000000001'");
  const remaining = await db.query(
    "select count(*)::int n from private.hunt_discoveries where user_id='00000000-0000-0000-0000-000000000001'"
  );
  if (remaining.rows[0].n !== 0) throw new Error('Account deletion failed to remove hunt history');
  console.log('Targeted challenge account deletion cascade passed.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
