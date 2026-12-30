// Isolated PostgreSQL (PGlite) behavioral test. No project credentials required.
// npm install --prefix /tmp/sq-test --no-audit --no-fund @electric-sql/pglite@0.3.14
// PGLITE_MODULE=/tmp/sq-test/node_modules/@electric-sql/pglite/dist/index.js node supabase/tests/session-achievements-fixture.mjs
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const dir = new URL('../migrations/', import.meta.url);
const read = name => readFileSync(new URL(name, dir), 'utf8');
const fn = (file, name) => {
  const source = read(file);
  const start = source.toLowerCase().indexOf('create or replace function public.' + name + '(');
  assert.ok(start >= 0);
  const body = source.slice(start);
  const marker = body.match(/\bas\s+(\$[a-z_]*\$)/i)[1];
  const end = body.indexOf(marker, body.indexOf(marker) + marker.length);
  return body.slice(0, end + marker.length + 1);
};
const u='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
grant usage on schema auth to public;
create table profiles(id uuid primary key, total_sessions int default 0, total_hours_skated numeric default 0, xp int default 0, level int default 1, updated_at timestamptz, current_streak int default 0, tricks_landed int default 0, parks_visited int default 0);
create table skate_activity_sessions(id uuid primary key default gen_random_uuid(), user_id uuid references profiles(id), spot_id uuid, spot_name text, started_at timestamptz default now(), ended_at timestamptz, duration_minutes int, trick_count int default 0, xp_awarded int default 0, status text default 'active', created_at timestamptz default now(), paused_total_seconds int default 0, paused_at timestamptz);
create unique index one_active on skate_activity_sessions(user_id) where status='active';
create table achievements(id uuid primary key default gen_random_uuid(), name text, requirement_type text, requirement_value int, xp_reward int default 0);
create table user_achievements(id uuid primary key default gen_random_uuid(), user_id uuid references profiles(id), achievement_id uuid references achievements(id), unlocked_at timestamp, unique(user_id,achievement_id));
grant select, insert, update, delete on user_achievements to authenticated;
alter table user_achievements enable row level security;
create policy "Users can view all achievements" on user_achievements for select using (true);
create policy "System can insert user achievements" on user_achievements for insert to authenticated with check (user_id=auth.uid());
create policy "Users can update their own achievements" on user_achievements for update using (user_id=auth.uid());
create table activity_feed(user_id uuid,activity_type text,title text,description text,xp_earned int);
create table xp_reward_ledger(id uuid primary key default gen_random_uuid(), user_id uuid references profiles(id),reward_key text,source text,xp_amount int check(xp_amount between 1 and 500),created_at timestamptz default now(),applied_at timestamptz,unique(user_id,reward_key));
create table spot_claims(user_id uuid, spot_id uuid, expires_at timestamptz);
create table challenge_submissions(user_id uuid,status text,approved_at timestamptz);
create table bounty_submissions(user_id uuid,status text,approved_at timestamptz);
create table spot_claim_submissions(user_id uuid,status text,reviewed_at timestamptz);
create table bingo_cell_submissions(user_id uuid,status text,reviewed_at timestamptz);
create table clip_votes(user_id uuid);
create table crew_members(user_id uuid,crew_id uuid);
create table crews(id uuid primary key,created_by uuid);
create function calculate_level(amount int) returns int language sql as $$select 1+amount/500$$;
insert into profiles(id) values ('${u}'),('${other}');
insert into achievements(name,requirement_type,requirement_value,xp_reward) values
 ('First Session','session_count',1,50),('Rookie','sessions_completed',1,50),
 ('Marathon Skater','session_duration',240,200),('Early Bird','early_session',1,100),
 ('Night Owl','night_session',1,100),('Regular','sessions_completed',10,200),
 ('On Fire','streak_days',7,300),('DIY Hero','diy_fixed',5,750);
select set_config('fixture.uid','${u}',false);
`);
await db.exec(fn('20261117130000_reconcile_start_session_live.sql','start_skate_activity_session'));
await db.exec(fn('20261117125752_20261117070000_live_session_pause_resume_tricks.sql','finish_skate_activity_session'));
await db.exec(fn('20260819053444_require_ledger_for_all_xp_increases.sql','increment_user_xp'));
await db.exec(fn('20260808193700_runtime_backend_repair.sql','check_and_unlock_achievements'));
await db.exec(fn('20260818161500_verified_activity_streaks.sql','get_verified_activity_streak'));
const migration = readdirSync(dir).find(x => x.endsWith('_verified_session_achievement_awards.sql'));
if (!process.env.BASELINE) await db.exec(read(migration));
const result = async (sql, params=[]) => (await db.query(sql,params)).rows;
const badges = async () => (await result('select a.name from user_achievements ua join achievements a on a.id=ua.achievement_id where ua.user_id=$1 order by a.name',[u])).map(r=>r.name);
let passed=0;
async function test(name, action) {
  await db.exec('begin');
  try { await action(); passed++; console.log('PASS',name); }
  finally { await db.exec('rollback'); }
}
async function createSession(seconds, pause=0, openPause=null) {
  const rows=await result(`insert into skate_activity_sessions(user_id,started_at,paused_total_seconds,paused_at)
  values($1,now()-make_interval(secs=>$2::integer+$3::integer+coalesce($4::integer,0)), $3, case when $4::integer is null then null else now()-make_interval(secs=>$4::integer) end) returning id`,[u,seconds,pause,openPause]);
  return rows[0].id;
}
const finish = async id => (await result('select finish_skate_activity_session($1,0) as outcome',[id]))[0].outcome;
await test('four hours saved; session XP stays capped, retry is idempotent',async()=>{
  const id=await createSession(14400,600,1200);
  const f=await finish(id);
  assert.equal(f.duration_minutes,240);
  assert.equal(f.xp_awarded,120);
  const [s]=await result('select duration_minutes,active_seconds,paused_total_seconds,paused_at,status from skate_activity_sessions where id=$1',[id]);
  assert.deepEqual(s,{duration_minutes:240,active_seconds:14400,paused_total_seconds:1800,paused_at:null,status:'completed'});
  const [p]=await result('select total_sessions,total_hours_skated from profiles where id=$1',[u]);
  assert.equal(p.total_sessions,1); assert.equal(Number(p.total_hours_skated),4);
  assert.deepEqual(await badges(),['First Session','Marathon Skater','Rookie']);
  const [ledger]=await result('select count(*)::int as n,sum(xp_amount)::int as xp from xp_reward_ledger where user_id=$1',[u]); 
  assert.equal(ledger.xp,420); // 120 session + 50 + 50 + 200 configured distinct badges
  assert.equal((await finish(id)).already_completed,true);
  assert.deepEqual((await result('select count(*)::int as n,sum(xp_amount)::int as xp from xp_reward_ledger where user_id=$1',[u]))[0],ledger);
  assert.equal((await result('select count(*)::int as n from activity_feed'))[0].n,1);
});
await test('239:59 does not qualify; zero-length taps and cancelled sessions do not count',async()=>{
  await finish(await createSession(0));
  assert.deepEqual(await badges(),[]);
  await db.exec(`insert into skate_activity_sessions(user_id,started_at,ended_at,status,duration_minutes) values ('${u}',now()-interval '5 hours',now(),'cancelled',300)`);
  await finish(await createSession(14399));
  assert.deepEqual(await badges(),['First Session','Rookie']);
});
await test('timezone captured at start and resumes preserve original timezone',async()=>{
  let r=(await result("select start_skate_activity_session_with_timezone(null,'Test spot','America/Los_Angeles') as s"))[0].s;
  assert.equal(r.resumed,false);
  let r2=(await result("select start_skate_activity_session_with_timezone(null,'Test spot','America/New_York') as s"))[0].s;
  assert.equal(r2.session_id,r.session_id);
  assert.equal((await result('select started_timezone from skate_activity_sessions where id=$1',[r.session_id]))[0].started_timezone,'America/Los_Angeles');

});
await test('invalid timezone stays unknown without blocking start',async()=>{
  const r=(await result("select start_skate_activity_session_with_timezone(null,'Test spot','bad/timezone') as s"))[0].s;
  assert.equal(r.resumed,false);
  assert.equal((await result('select started_timezone from skate_activity_sessions where id=$1',[r.session_id]))[0].started_timezone,null);
});
await test('early and night boundaries use recorded local time, UTC and unknown zone do not falsely qualify',async()=>{
  await db.exec(`insert into skate_activity_sessions(user_id,started_at,ended_at,status,duration_minutes,active_seconds,started_timezone) values
  ('${u}','2026-03-08T15:00:00Z','2026-03-08T15:01:00Z','completed',1,60,'America/Los_Angeles'),
  ('${u}','2026-12-25T06:00:00Z','2026-12-25T06:01:00Z','completed',1,60,'America/Los_Angeles'),
  ('${u}','2026-12-25T03:00:00Z','2026-12-25T03:01:00Z','completed',1,60,null)`);
  let ret=(await result('select check_and_unlock_achievements($1) as rows',[u]))[0].rows;
  assert.ok(ret.every(x=>x.id===x.achievement_id));
  assert.deepEqual(await badges(),['First Session','Rookie']);
  await db.exec(`insert into skate_activity_sessions(user_id,started_at,ended_at,status,duration_minutes,active_seconds,started_timezone) values
  ('${u}','2026-03-08T14:59:59Z','2026-03-08T15:01:00Z','completed',1,60,'America/Los_Angeles'),
  ('${u}','2026-12-25T06:00:01Z','2026-12-25T06:01:01Z','completed',1,60,'America/Los_Angeles')`);
  ret=(await result('select check_and_unlock_achievements($1) as rows',[u]))[0].rows;
  assert.equal(ret.length,2);
  assert.deepEqual(await badges(),['Early Bird','First Session','Night Owl','Rookie']);
  assert.deepEqual((await result('select check_and_unlock_achievements($1) as rows',[u]))[0].rows,[]);
});
await test('old capped duration stays as recorded; no invented marathon or timezone badge',async()=>{
  await db.exec(`insert into skate_activity_sessions(user_id,started_at,ended_at,status,duration_minutes) values ('${u}',now()-interval '5 hours',now(),'completed',60)`);
  await result('select check_and_unlock_achievements($1)',[u]);
  assert.deepEqual(await badges(),['First Session','Rookie']);
});
await test('authenticated callers cannot grant badges directly or award another user',async()=>{
  await assert.rejects(()=>result('select check_and_unlock_achievements($1)',[other]),/not authorized/);
  // Roll back the failed statement before attempting a role-restricted direct insert.
});
await test('installed Alpha start and finish RPC signatures remain usable',async()=>{
  const r=(await result("select start_skate_activity_session(null,'Legacy spot') as s"))[0].s;
  assert.equal(r.resumed,false);
  await db.exec(`update skate_activity_sessions set started_at=now()-interval '2 minutes' where id='${r.session_id}'`);
  const f=await finish(r.session_id);
  assert.equal(f.duration_minutes,2);
  assert.deepEqual(await badges(),['First Session','Rookie']);
});
await test("finish cannot mutate another user's session",async()=>{
  const rows=await result("insert into skate_activity_sessions(user_id,started_at) values($1,now()-interval '4 hours') returning id",[other]);
  await assert.rejects(()=>finish(rows[0].id),/session not found/);
});
await test('regular unlocks at ten real completed sessions',async()=>{
  for(let i=0;i<9;i++) await finish(await createSession(60));
  assert.deepEqual(await badges(),['First Session','Rookie']);
  await finish(await createSession(60));
  assert.deepEqual(await badges(),['First Session','Regular','Rookie']);
});
await test('direct self-award is denied',async()=>{
  await db.exec('set local role authenticated');
  await assert.rejects(()=>db.exec(`insert into user_achievements(user_id,achievement_id,unlocked_at) values ('${u}',gen_random_uuid(),now())`),/permission denied|row-level security/);
});
await test('stale profile streak and other-user activity cannot award a streak badge',async()=>{
  await result('update profiles set current_streak=7 where id=$1',[u]);
  await result(`insert into xp_reward_ledger(user_id,reward_key,source,xp_amount,created_at,applied_at)
    select $1,'test-other-streak:'||d,'verified_fixture',1,current_date-d+time '12:00',now()
    from generate_series(0,6) d`,[other]);
  await result(`insert into challenge_submissions(user_id,status,approved_at)
    select $1,'PENDING',current_date-d+time '12:00' from generate_series(0,6) d`,[u]);
  assert.equal((await result('select get_verified_activity_streak() as s'))[0].s.current_streak,0);
  assert.deepEqual((await result('select check_and_unlock_achievements($1) as rows',[u]))[0].rows,[]);
  assert.deepEqual(await badges(),[]);
});
await test('verified own seven-day streak awards badge even when legacy profile is zero; retry is idempotent',async()=>{
  await result(`insert into xp_reward_ledger(user_id,reward_key,source,xp_amount,created_at,applied_at)
    select $1,'test-streak:'||d,'verified_fixture',1,current_date-d+time '12:00',now()
    from generate_series(1,6) d`,[u]);
  await result(`insert into bounty_submissions(user_id,status,approved_at) values($1,'APPROVED',now())`,[u]);
  const [p]=await result('select current_streak,xp from profiles where id=$1',[u]);
  assert.equal(p.current_streak,0);
  assert.equal((await result('select get_verified_activity_streak() as s'))[0].s.current_streak,7);
  const [award]=await result('select check_and_unlock_achievements($1) as rows',[u]);
  assert.deepEqual(award.rows.map(a=>a.name),['On Fire']);
  assert.deepEqual(await badges(),['On Fire']);
  assert.deepEqual((await result('select check_and_unlock_achievements($1) as rows',[u]))[0].rows,[]);
  assert.equal((await result('select xp from profiles where id=$1',[u]))[0].xp,p.xp);
});
console.log(`${passed} behavioral tests passed`);
await db.close();
