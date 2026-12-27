// Isolated PostgreSQL (PGlite); no hosted DB or project credentials.
// npm install --prefix /tmp/skq-presence-test --save-exact --ignore-scripts @electric-sql/pglite@0.3.14
// PGLITE_MODULE=/tmp/skq-presence-test/node_modules/@electric-sql/pglite/dist/index.js node scripts/presence-proof-local/fixture.mjs
// BASELINE=1 runs the privacy assertions without the review-only proposal (expected red).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const a = '00000000-0000-4000-8000-000000000011';
const b = '00000000-0000-4000-8000-000000000012';
const c = '00000000-0000-4000-8000-000000000013';
const rows = async (sql, args = []) => (await db.query(sql,args)).rows;
const exec = sql => db.exec(sql);
try {
  // Relevant schema and policies observed Dec 27; unrelated production reward
  // triggers and full Auth/PostgREST not included in this local fixture.
  await exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create schema private;
  grant usage on schema auth to public;
  grant usage on schema private to authenticated;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
  create table public.profiles(id uuid primary key,is_public boolean);
  insert into public.profiles values ('${a}',true),('${b}',true),('${c}',true);
  grant select on public.profiles to authenticated;
  alter table public.profiles enable row level security;
  create policy "Public profiles are viewable by everyone" on public.profiles for select using (is_public = true or (select auth.uid()) = id);
  create table public.blocked_users(id uuid primary key default gen_random_uuid(),user_id uuid references public.profiles(id) on delete cascade,blocked_user_id uuid references public.profiles(id) on delete cascade,blocked_at timestamp default now(),unique(user_id,blocked_user_id));
  grant select,insert,update,delete on public.blocked_users to authenticated;
  alter table public.blocked_users enable row level security;
  create policy "Enable read access for all users" on public.blocked_users for select using(true);
  create table public.live_checkins(id uuid primary key default gen_random_uuid(),user_id uuid references public.profiles(id) on delete cascade,park_id uuid,park_name text,latitude double precision,longitude double precision,message text,expires_at timestamptz default now()+interval '4 hours',created_at timestamptz default now(),stance text);
  grant select on public.live_checkins to authenticated,anon;
  alter table public.live_checkins enable row level security;
  create policy anyone_can_view_checkins on public.live_checkins for select to authenticated using(true);
  `);
  await exec(readFileSync(new URL('../../supabase/migrations/20261225194954_add_location_free_skating_now.sql',import.meta.url),'utf8'));
  if (!process.env.BASELINE) await exec(readFileSync(new URL('./spot-read-policy-proposal.sql',import.meta.url),'utf8'));
  async function identity(id,role = 'authenticated') {
    await exec('reset role');
    await rows("select set_config('fixture.uid',$1,false)",[id]);
    await exec(role === 'anon' ? 'set role anon' : 'set role authenticated');
  }
  const spotRows = id => rows('select user_id,latitude,longitude,message from public.live_checkins where user_id=$1',[id]);
  const cruisingRows = id => rows('select user_id,started_at,expires_at from public.skating_now where user_id=$1',[id]);
  const start = () => rows('select public.start_skating_now() as expiry');
  await rows("insert into public.live_checkins(user_id,park_name,latitude,longitude,message) values($1,'synthetic spot',0,0,'fixture')",[a]);
  await identity(b);
  assert.equal((await spotRows(a)).length,1);
  console.log('PASS: existing public peer spot read');
  await exec('reset role');
  await rows('update public.profiles set is_public=false where id=$1',[a]);
  await identity(b);
  assert.equal((await spotRows(a)).length,0,'private profile spot data must not be readable by another user');
  await identity(a);
  assert.equal((await spotRows(a)).length,1);
  console.log('PASS: private spot hidden from peer, owner read preserved');
  await exec('reset role');
  await rows('update public.profiles set is_public=true where id=$1',[a]);
  for (const [blocker,blocked] of [[a,b],[b,a]]) {
    await rows('insert into public.blocked_users(user_id,blocked_user_id) values($1,$2)',[blocker,blocked]);
    await identity(b);
    assert.equal((await spotRows(a)).length,0);
    await identity(c);
    assert.equal((await spotRows(a)).length,1);
    await exec('reset role');
    await rows('delete from public.blocked_users where user_id=$1 and blocked_user_id=$2',[blocker,blocked]);
  }
  console.log('PASS: both directions of blocking; unrelated public peer unaffected');
  await identity('', 'anon');
  assert.equal((await spotRows(a)).length,0);
  await assert.rejects(() => start(), e => e.code === '42501');
  console.log('PASS: anonymous spot reads and cruising RPC denied');
  await identity(a);
  const first = (await start())[0].expiry;
  assert.equal((await cruisingRows(a)).length,1);
  assert.equal((await rows('select count(*)::int as n from public.live_checkins where user_id=$1 and expires_at>now()',[a]))[0].n,0);
  await start();
  const [current] = await cruisingRows(a);
  assert.equal(new Date(current.expires_at)-new Date(current.started_at),3600000);
  assert.ok(first);
  await identity(b);
  assert.equal((await cruisingRows(a)).length,1);
  assert.equal((await rows('delete from public.skating_now where user_id=$1 returning user_id',[a])).length,0);
  console.log('PASS: exact presence migration starts/renews, expires old broadcast, peer can read but cannot stop');
  await exec('reset role');
  await rows('update public.profiles set is_public=false where id=$1',[a]);
  await identity(b);
  assert.equal((await cruisingRows(a)).length,0);
  await exec('reset role');
  await rows('update public.profiles set is_public=true where id=$1',[a]);
  for (const [blocker,blocked] of [[a,b],[b,a]]) {
    await rows('insert into public.blocked_users(user_id,blocked_user_id) values($1,$2)',[blocker,blocked]);
    await identity(b);
    assert.equal((await cruisingRows(a)).length,0);
    await exec('reset role');
    await rows('delete from public.blocked_users where user_id=$1 and blocked_user_id=$2',[blocker,blocked]);
  }
  console.log('PASS: exact cruising privacy in both block directions');
  await identity(a);
  assert.equal((await rows('delete from public.skating_now where user_id=$1 returning user_id',[a])).length,1);
  await identity(a);
  assert.equal((await cruisingRows(a)).length,0);
  await start();
  await exec('reset role');
  await rows("insert into public.live_checkins(user_id,park_name) values($1,'synthetic new spot')",[a]);
  assert.equal((await cruisingRows(a)).length,0);
  await identity(a);
  assert.equal((await spotRows(a)).length,2); // preserve public/own old history
  console.log('PASS: owner stop persists and exact mode-switch trigger clears cruising status');
  console.log('PASS: all presence privacy fixture cases');
} finally { await db.close(); }
