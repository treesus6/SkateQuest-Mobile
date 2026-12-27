// Isolated PostgreSQL, synthetic identities, no credentials or network.
// npm install --prefix /tmp/skq-crew-test --save-exact --ignore-scripts @electric-sql/pglite@0.6.4
// PGLITE_MODULE=/tmp/skq-crew-test/node_modules/@electric-sql/pglite/dist/index.js node scripts/crew-owner-proof-local/fixture.mjs
// BASELINE=1 omits the review-only RLS proposal (expected rejection test failure).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const [owner,member,invitee,solo] = [1,2,3,4].map(n=>'00000000-0000-4000-8000-00000000000'+n);
const crew = '00000000-0000-4000-9000-000000000001';
const chat = '00000000-0000-4000-9000-000000000002';
const migration = name => readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const rows = async (q,args=[]) => (await db.query(q,args)).rows;
const exec = q => db.exec(q);
async function asUser(id) {
  await exec('reset role');
  await rows("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  await exec('set role authenticated');
}
const membership = id => rows('select user_id,role from public.crew_members where crew_id=$1 and user_id=$2',[crew,id]);
const count = async () => (await rows('select member_count from public.crews where id=$1',[crew]))[0].member_count;
const directDelete = (id,crewId=crew) => rows('delete from public.crew_members where crew_id=$1 and user_id=$2 returning user_id',[crewId,id]);
try {
  // Relevant live-shaped policies and columns. Production Auth user lifecycle,
  // other conversation policies and unrelated application tables not modeled.
  await exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table public.profiles(id uuid primary key);
    create table public.crews(id uuid primary key default gen_random_uuid(),name text unique,description text,created_by uuid,member_count integer default 0,total_xp integer default 0);
    create table public.crew_members(id uuid primary key default gen_random_uuid(),crew_id uuid references public.crews(id) on delete cascade,user_id uuid references public.profiles(id),joined_at timestamptz default now(),unique(crew_id,user_id));
    create table public.notifications(user_id uuid,type text,title text,body text,data jsonb);
    create table public.conversations(id uuid primary key,crew_id uuid references public.crews(id) on delete cascade,type text);
    create table public.conversation_members(conversation_id uuid references public.conversations(id) on delete cascade,user_id uuid references public.profiles(id),unique(conversation_id,user_id));
    alter table public.crews enable row level security;
    alter table public.crew_members enable row level security;
    grant select on public.crews to authenticated;
    grant select,insert,update,delete on public.crew_members to authenticated;
    create policy "Anyone can view crews" on public.crews for select using(true);
    create policy "Anyone can view crew members" on public.crew_members for select using(true);
    create policy "Users can join crews as themselves" on public.crew_members for insert to authenticated with check(user_id=auth.uid());
    create policy "Users can leave crews" on public.crew_members for delete to authenticated using(user_id=auth.uid());
    insert into public.profiles values ('${owner}'),('${member}'),('${invitee}'),('${solo}');
    insert into public.crews(id,name,created_by) values('${crew}','Fixture crew','${owner}');
    insert into public.conversations values('${chat}','${crew}','crew');
  `);
  const messaging = migration('20260819043026_secure_messaging_and_crew_membership.sql');
  const begin = messaging.indexOf('create or replace function private.sync_crew_conversation_member()');
  const end = messaging.indexOf('create or replace function public.mark_messages_read(',begin);
  assert.ok(begin >= 0 && end > begin);
  await exec(messaging.slice(begin,end));
  await rows('insert into public.crew_members(crew_id,user_id) values($1,$2),($1,$3)',[crew,owner,member]);
  await exec(migration('20260819044012_make_crew_creation_and_counts_server_managed.sql'));
  await exec(migration('20260820072000_secure_crew_invites_and_member_management.sql'));
  await exec(migration('20261227090000_restore_crew_member_roles.sql'));
  if (!process.env.BASELINE) await exec(readFileSync(new URL('./owner-leave-policy-proposal.sql',import.meta.url),'utf8'));
  await asUser(owner);
  assert.equal((await membership(owner))[0].role,'owner');
  assert.equal(await count(),2);
  await assert.rejects(()=>rows('select public.leave_crew($1)',[crew]),/Transfer ownership/);
  assert.equal((await directDelete(owner)).length,0,'direct owner DELETE must not bypass leave_crew RPC');
  assert.equal((await membership(owner)).length,1);
  assert.equal(await count(),2);
  await exec('reset role');
  assert.equal((await rows('select user_id from public.conversation_members where conversation_id=$1 and user_id=$2',[chat,owner])).length,1);
  console.log('PASS: populated owner cannot orphan crew or lose chat membership through raw DELETE');
  await asUser(member);
  assert.equal((await directDelete(owner)).length,0);
  assert.equal((await directDelete(member)).length,1);
  assert.equal(await count(),1);
  await exec('reset role');
  assert.equal((await rows('select user_id from public.conversation_members where conversation_id=$1 and user_id=$2',[chat,member])).length,0);
  console.log('PASS: old-client ordinary self-leave still updates count and chat membership; other-user delete denied');
  await asUser(owner);
  const invite=(await rows('select public.invite_to_crew($1,$2) as result',[crew,invitee]))[0].result.invite_id;
  await asUser(invitee);
  await rows('select public.respond_crew_invite($1,true)',[invite]);
  assert.equal((await membership(invitee))[0].role,'member');
  await asUser(owner);
  await rows('select public.remove_crew_member($1,$2)',[crew,invitee]);
  assert.equal(await count(),1);
  console.log('PASS: existing invite/accept/owner remove RPCs remain compatible');
  assert.equal((await directDelete(owner)).length,0,'solo owner direct DELETE must not orphan crew');
  await rows('select public.leave_crew($1)',[crew]);
  assert.equal((await rows('select id from public.crews where id=$1',[crew])).length,0);
  await asUser(solo);
  const created=(await rows("select public.create_crew('New crew','') as id"))[0].id;
  assert.equal((await rows('select role from public.crew_members where crew_id=$1 and user_id=$2',[created,solo]))[0].role,'owner');
  assert.equal((await directDelete(solo,created)).length,0);
  await rows('select public.leave_crew($1)',[created]);
  assert.equal((await rows('select id from public.crews where id=$1',[created])).length,0);
  console.log('PASS: solo owner uses existing atomic leave RPC; crew creation still works');
  console.log('PASS: all crew owner departure fixture cases');
} finally { await db.close(); }
