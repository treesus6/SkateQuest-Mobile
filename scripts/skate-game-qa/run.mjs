import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = new PGlite();
const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const migration = name => read('../../supabase/migrations/' + name + '.sql');
const [a, b, outsider] = [1, 2, 3].map(n => '00000000-0000-0000-0000-00000000000' + n);
const scalar = async (sql, ...params) =>
  (await db.query('select ' + sql, params, { rowMode: 'array' })).rows[0][0];
const login = user => scalar("set_config('request.jwt.claim.sub',$1,false)", user);
const create = opponent => scalar('create_skate_game($1)', opponent);
const legacy = (id, trick, landed, media = null) =>
  scalar('submit_skate_game_turn($1,$2,$3,$4)', id, trick, landed, media);
const play = (id, trick, landed, expected, phase, media = null) =>
  scalar('submit_skate_game_turn_v2($1,$2,$3,$4,$5,$6)', id, trick, landed, expected, phase, media);

try {
  await db.exec(await read('fixture.sql'));
  const policies = await migration('20260804232950_fix_rls_auth_initplan_perf_full');
  await db.exec(policies.match(/ALTER POLICY "Users can view their games"[^;]+;/)[0]);
  for (const file of [
    '20260821154500_secure_real_skate_game_rounds',
    '20260821155000_repair_skate_game_profile_foreign_keys',
    '20260824194640_restrict_skate_game_rpc_execution',
  ])
    await db.exec(await migration(file));
  await db.exec('set role authenticated');
  await login(a);
  const id = await create(b);
  await assert.rejects(create(b), /active game already exists/);
  await login(b);
  await assert.rejects(create(a), /active game already exists/);
  await assert.rejects(legacy(id, 'Ollie', true), /not your turn/);
  await login(outsider);
  assert.equal(await scalar('count(*)::int from skate_games'), 0);
  await assert.rejects(legacy(id, 'Ollie', true), /not a player/);
  await login(a);
  await assert.rejects(create(a), /another skater/);
  await assert.rejects(legacy(id, ' ', true), /Enter the trick/);
  await assert.rejects(legacy(id, 'Ollie', true, b), /does not belong/);
  assert.equal((await legacy(id, 'Ollie', true, a)).turn_phase, 'match');
  await login(b);
  assert.equal((await legacy(id, 'Ollie', true)).turn_phase, 'set');
  await db.exec('begin');
  assert.equal((await legacy(id, 'Ollie', true)).turn_phase, 'match');
  await db.exec('rollback');
  console.log('Reproduced legacy match retry being recorded as a fresh set.');
  await db.exec('reset role');
  // Model the two inserts after both concurrent callers have passed the existence check.
  const duplicate =
    "insert into skate_games(challenger_id,opponent_id,status) values ($1,$2,'active')";
  await db.exec('begin');
  await db.query(duplicate, [b, a]);
  assert.equal(await scalar('count(*)::int from skate_games'), 2);
  await db.exec('rollback');
  console.log('Fixture permits a reversed duplicate insert without the draft index.');
  await db.exec(await read('draft.sql'));
  await assert.rejects(db.query(duplicate, [b, a]), { code: '23505' });
  await db.exec('set role anon');
  await assert.rejects(play(id, 'Ollie', true, 3, 'set'), { code: '42501' });
  await db.exec('set role authenticated');
  await login(outsider);
  await assert.rejects(play(id, 'Ollie', true, 3, 'set'), /Game unavailable/);
  await login(b);
  await assert.rejects(play(id, 'Ollie', true, 2, 'match'), /Turn changed/);
  await assert.rejects(play(id, 'Ollie', true, 3, 'match'), /Turn changed/);
  await assert.rejects(play(id, 'Ollie', null, 3, 'set'), /outcome required/);
  assert.equal((await play(id, 'Manual', false, 3, 'set')).current_turn, a);
  for (let i = 0; i < 5; i++) {
    await login(a);
    const turn = 4 + i * 2;
    assert.equal((await play(id, 'Kickflip', true, turn, 'set', a)).current_turn, b);
    await login(b);
    await assert.rejects(play(id, 'Manual', false, turn + 1, 'match'), /Turn changed/);
    const result = await play(id, 'Kickflip', false, turn + 1, 'match');
    assert.equal(result.opponent_letters, 'SKATE'.slice(0, i + 1));
    assert.equal(result.letter_awarded, 'SKATE'[i]);
    assert.equal(result.status, i === 4 ? 'completed' : 'active');
  }
  assert.equal(await scalar('winner_id from skate_games where id=$1', id), a);
  assert.equal(await scalar('count(*)::int from skate_game_turns where game_id=$1', id), 13);
  await assert.rejects(legacy(id, 'Ollie', true), /not active/);
  const rematch = await create(a);
  assert.notEqual(rematch, id);
  assert.equal((await play(rematch, 'Ollie', true, 1, 'set')).current_turn, a);
  await login(a);
  assert.equal((await play(rematch, 'Ollie', true, 2, 'match')).turn_phase, 'set');
  await assert.rejects(play(rematch, 'Ollie', true, 2, 'match'), /Turn changed/);
  await db.exec('reset role');
  await db.exec(await read('rollback.sql'));
  await db.exec('set role authenticated');
  assert.equal((await legacy(rematch, 'Manual', false)).current_turn, b);
  console.log(
    'S.K.A.T.E. lifecycle, negative cases, rematch, retry protection and rollback passed.'
  );
} finally {
  await db.close();
}
