import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const sql = s => db.exec(s);
const q = async s => (await db.query(s)).rows;
const a='00000000-0000-4000-8000-000000000001', b='00000000-0000-4000-8000-000000000002';
const ev='00000000-0000-4000-8000-000000000011', big='00000000-0000-4000-8000-000000000012', zero='00000000-0000-4000-8000-000000000013', expired='00000000-0000-4000-8000-000000000014', future='00000000-0000-4000-8000-000000000015', legacy='00000000-0000-4000-8000-000000000016';
const conflict='00000000-0000-4000-8000-000000000017';
const as=async user=>sql("reset role; set role authenticated; select set_config('request.jwt.claim.sub','"+user+"',false)");
const claim=async id=>(await q("select public.claim_seasonal_reward('"+id+"') as result"))[0].result;
try {
  await sql(`
create role authenticated; create role anon;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated,anon;
create table profiles(id uuid primary key,xp integer default 0,level integer default 1,updated_at timestamptz default now());
create table seasonal_events(id uuid primary key default gen_random_uuid(),name text not null,description text,start_date timestamptz,end_date timestamptz,rewards jsonb default '{}',created_at timestamptz default now());
create table seasonal_reward_claims(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,event_id uuid not null references seasonal_events(id) on delete cascade,claim_date date not null default current_date,day_number integer not null check(day_number between 1 and 366),xp_awarded integer not null check(xp_awarded>=0),created_at timestamptz not null default now(),unique(user_id,event_id,claim_date));
create table xp_reward_ledger(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,reward_key text not null,source text not null,xp_amount integer not null check(xp_amount>0 and xp_amount<=500),created_at timestamptz not null default now(),applied_at timestamptz,unique(user_id,reward_key));
alter table seasonal_events enable row level security;
alter table seasonal_reward_claims enable row level security;
alter table xp_reward_ledger enable row level security;
grant select,insert,update,delete on seasonal_events,seasonal_reward_claims to authenticated;
create policy anyone_can_view_seasonal_events on seasonal_events for select to authenticated using(true);
create policy "Users view own seasonal claims" on seasonal_reward_claims for select to authenticated using((select auth.uid())=user_id);
insert into profiles(id) values ('${a}'),('${b}');
insert into seasonal_events(id,name,start_date,end_date,rewards) values
('${ev}','Fixture normal',now()-interval '1 hour',now()+interval '10 days','{"xp_multiplier":2}'),
('${big}','Fixture large',now()-interval '1 hour',now()+interval '10 days','{"xp_multiplier":24}'),
('${zero}','Fixture zero',now()-interval '1 hour',now()+interval '10 days','{"xp_multiplier":0}'),
('${expired}','Fixture expired',now()-interval '3 days',now()-interval '2 days','{}'),
('${future}','Fixture future',now()+interval '1 day',now()+interval '2 days','{}'),
('${legacy}','Fixture legacy',now()-interval '1 hour',now()+interval '10 days','{}');
insert into seasonal_reward_claims(user_id,event_id,day_number,xp_awarded) values ('${a}','${legacy}',1,25);
`);
  await sql(await readFile(new URL('./baseline-live-functions.sql',import.meta.url),'utf8'));
  await sql('revoke execute on function claim_seasonal_reward(uuid) from public,anon; grant execute on function claim_seasonal_reward(uuid) to authenticated;');
  if (!process.env.SEASONAL_RED) await sql(await readFile(new URL('./seasonal-ledger-proposal.sql',import.meta.url),'utf8'));
  await sql(`insert into seasonal_events(id,name,start_date,end_date,rewards) values ('${conflict}','Fixture ambiguous ledger',now()-interval '1 hour',now()+interval '10 days','{}');`);
  await as(a);
  assert.deepEqual(await claim(expired),{error:'inactive event'});
  assert.deepEqual(await claim(future),{error:'inactive event'});
  assert.deepEqual(await claim(legacy),{claimed:false,day_number:1});
  assert.deepEqual(await claim(ev),{claimed:true,day_number:1,xp_awarded:50});
  assert.deepEqual(await claim(ev),{claimed:false,day_number:1});
  assert.deepEqual(await claim(big),{claimed:true,day_number:1,xp_awarded:600});
  assert.deepEqual(await claim(zero),{claimed:true,day_number:1,xp_awarded:0});
  assert.equal((await q('select count(*)::int as n from seasonal_reward_claims'))[0].n,4);
  await assert.rejects(q("insert into seasonal_reward_claims(user_id,event_id,day_number,xp_awarded) values ('"+a+"','"+future+"',1,123)"),/row-level security/);
  await as(b);
  assert.equal((await q('select count(*)::int as n from seasonal_reward_claims'))[0].n,0);
  assert.deepEqual(await claim(ev),{claimed:true,day_number:1,xp_awarded:50});
  await as('');
  await assert.rejects(claim(ev),/Authentication required/);
  await sql('reset role');
  await sql(`insert into xp_reward_ledger(user_id,reward_key,source,xp_amount,applied_at) values ('${a}','seasonal:'||'${conflict}'||':'||current_date::text,'seasonal_reward',25,now());`);
  await as(a);
  await assert.rejects(claim(conflict),/Seasonal reward ledger does not match the claim/);
  await sql('reset role');
  assert.equal((await q(`select count(*)::int as n from seasonal_reward_claims where event_id='${conflict}'`))[0].n,0);
  assert.deepEqual(await q('select xp from profiles order by id'),[{xp:650},{xp:50}]);
  assert.deepEqual(await q(`select xp_amount from xp_reward_ledger where applied_at is not null and reward_key not like '%${conflict}%' order by xp_amount`),[{xp_amount:50},{xp_amount:50},{xp_amount:100},{xp_amount:500}]);
  assert.equal((await q("select count(*)::int as n from seasonal_reward_claims"))[0].n,5);
  console.log('PASS: active windows, exact XP and chunked ledger, zero XP, legacy/duplicate claim, per-user isolation, unauthenticated and forged write denial, ambiguous ledger rollback');
} finally { await db.close(); }
