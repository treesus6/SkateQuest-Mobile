// Disposable in-memory PostgreSQL. Synthetic IDs and JWT claims, no network or project credentials.
// npm install --prefix /tmp/skq-moderation-test --save-exact --ignore-scripts @electric-sql/pglite@0.3.14
// PGLITE_MODULE=/tmp/skq-moderation-test/node_modules/@electric-sql/pglite/dist/index.js node scripts/moderation-proof-local/fixture.mjs
// BASELINE=1 runs the same assertions without the proposal and should fail.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const reporter = '00000000-0000-4000-8000-000000000001';
const subject = '00000000-0000-4000-8000-000000000002';
const admin = '00000000-0000-4000-8000-000000000003';
const stranger = '00000000-0000-4000-8000-000000000004';
const legacy = '00000000-0000-4000-8000-000000000005';

// Relevant catalog definition observed 2026-12-27; unrelated production tables excluded.
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('fixture.jwt',true),''),'{}')::jsonb$$;
grant usage on schema auth to public;
create table public.profiles(id uuid primary key);
insert into public.profiles values ('${reporter}'),('${subject}'),('${admin}'),('${stranger}');
create table public.user_reports(
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references public.profiles(id) on delete cascade,
 reported_user_id uuid not null references public.profiles(id) on delete cascade,
 report_type text not null check(report_type in ('abuse','harassment','inappropriate_content','fraud','spam','other')),
 reason text not null, context text, context_id text,
 status text default 'pending' check(status in ('pending','reviewed','resolved','dismissed')),
 moderator_notes text, moderator_id uuid references public.profiles(id) on delete set null,
 reviewed_at timestamptz, created_at timestamptz default now()
);
grant select,insert,update on public.user_reports to anon,authenticated;
alter table public.user_reports enable row level security;
create policy "Users can submit reports" on public.user_reports for insert to authenticated
 with check (reporter_id = (select auth.uid()));
create policy "Users can view their own reports" on public.user_reports for select to authenticated
 using ((reporter_id = (select auth.uid())) or (reported_user_id = (select auth.uid()))
 or coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin');
create policy "Admins can update report status" on public.user_reports for update to authenticated
 using (coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin')
 with check (coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin');
CREATE OR REPLACE FUNCTION public.report_user(p_reporter_id uuid, p_reported_user_id uuid, p_report_type text, p_reason text, p_context text, p_context_id text)
 RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ declare v_id uuid; begin if auth.uid() is null or auth.uid()<>p_reporter_id then raise exception 'not authorized'; end if; if p_reporter_id=p_reported_user_id then raise exception 'cannot report yourself'; end if; select id into v_id from user_reports where reporter_id=p_reporter_id and reported_user_id=p_reported_user_id and created_at>now()-interval '24 hours' and status='pending' limit 1; if v_id is not null then return v_id; end if; insert into user_reports(reporter_id,reported_user_id,report_type,reason,context,context_id) values(p_reporter_id,p_reported_user_id,p_report_type,p_reason,p_context,p_context_id) returning id into v_id; return v_id; end $function$;
revoke execute on function public.report_user(uuid,uuid,text,text,text,text) from public,anon;
grant execute on function public.report_user(uuid,uuid,text,text,text,text) to authenticated;
insert into public.user_reports(id,reporter_id,reported_user_id,report_type,reason,status,moderator_id,moderator_notes)
 values ('${legacy}','${stranger}','${subject}','spam','legacy fixture','reviewed','${admin}','existing note');
`);
const run = (q, args = []) => db.query(q, args);
const rows = async (q, args = []) => (await run(q,args)).rows;
async function identity(role, uid = '', appRole = 'user', userRole = 'user') {
  await db.exec('reset role');
  await run("select set_config('fixture.uid',$1,false),set_config('fixture.jwt',$2,false)",
    [uid,JSON.stringify({app_metadata:{role:appRole},user_metadata:{role:userRole}})]);
  await db.exec(role === 'anon' ? 'set role anon' : 'set role authenticated');
}
const insert = (columns = '', val = '', extra = []) => run(
  `insert into public.user_reports(reporter_id,reported_user_id,report_type,reason${columns})
    values($1,$2,'spam','synthetic'${val}) returning id`, [reporter,subject,...extra]);
const deny = async (action, label) => {
  await assert.rejects(action, error => error.code === '42501', label);
  console.log('PASS denied:',label);
};
try {
  if (!process.env.BASELINE) {
    await db.exec(readFileSync(new URL('./insert-policy-proposal.sql',import.meta.url),'utf8'));
  }
  await identity('authenticated',reporter);
  for (const status of ['reviewed','dismissed','resolved',null]) {
    await deny(() => insert(',status',',$3',[status]),'caller-selected status '+String(status));
  }
  await deny(() => insert(',moderator_id',',$3',[admin]),'caller-selected moderator');
  await deny(() => insert(',moderator_notes',',$3',['fake']),'caller-selected notes');
  await deny(() => insert(',reviewed_at',',$3',['2026-12-27T00:00:00Z']),'caller-selected review timestamp');
  await deny(() => run("insert into public.user_reports(reporter_id,reported_user_id,report_type,reason) values($1,$1,'spam','self')",[reporter]),'self-report via direct insert');
  await deny(() => run("insert into public.user_reports(reporter_id,reported_user_id,report_type,reason) values($1,$2,'spam','spoof')",[stranger,subject]),'other reporter identity');
  const [direct] = (await insert()).rows;
  const [stored] = await rows('select status,moderator_id,moderator_notes,reviewed_at from public.user_reports where id=$1',[direct.id]);
  assert.deepEqual(stored,{status:'pending',moderator_id:null,moderator_notes:null,reviewed_at:null});
  console.log('PASS legacy direct insert with defaults and owner readback');

  // A different target avoids deduplicating against the preceding direct insert.
  const rpc = () => rows("select public.report_user($1,$2,'abuse','fixture',null,null) as id",[reporter,stranger]);
  const [{id}] = await rpc();
  assert.equal((await rpc())[0].id,id);
  assert.equal((await rows('select status from public.user_reports where id=$1',[id]))[0].status,'pending');
  console.log('PASS existing six-argument invoker RPC and pending dedupe');
  await assert.rejects(() => rows("select public.report_user($1,$1,'abuse','self',null,null)",[reporter]),/cannot report yourself/);
  await assert.rejects(() => rows("select public.report_user($1,$2,'abuse','spoof',null,null)",[stranger,subject]),/not authorized/);

  await identity('authenticated',reporter,'user','admin');
  assert.equal((await rows("update public.user_reports set status='dismissed' where id=$1 returning id",[id])).length,0);
  assert.equal((await rows('select id from public.user_reports where id=$1',[legacy])).length,0);
  console.log('PASS ordinary user cannot moderate or forge admin via user_metadata');
  await identity('anon');
  await deny(() => insert(),'anonymous direct insert');
  await deny(() => rpc(),'anonymous RPC');
  assert.equal((await rows('select id from public.user_reports')).length,0);
  await identity('authenticated',admin,'admin');
  const [review] = await rows("update public.user_reports set status='reviewed',moderator_id=$2,reviewed_at=now() where id=$1 and status='pending' returning id,status,moderator_id",[id,admin]);
  assert.deepEqual(review,{id,status:'reviewed',moderator_id:admin});
  await identity('authenticated',reporter); // new role/claims context, not real Auth login
  assert.equal((await rows('select status from public.user_reports where id=$1',[id]))[0].status,'reviewed');
  await identity('authenticated',admin,'admin');
  assert.deepEqual((await rows('select status,moderator_notes from public.user_reports where id=$1',[legacy]))[0],{status:'reviewed',moderator_notes:'existing note'});
  console.log('PASS admin review readback and historical row unchanged');
  console.log('PASS all moderation insert-policy fixture cases');
} finally { await db.close(); }
