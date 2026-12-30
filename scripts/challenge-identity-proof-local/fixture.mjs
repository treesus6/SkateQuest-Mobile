import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const sql=s=>db.exec(s);
const q=async s=>(await db.query(s)).rows;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const a=id(1),judges=Array.from({length:10},(_,i)=>id(i+2)),challenge=id(30),media=id(31),otherMedia=id(32),image=id(33);
const as=async user=>sql("reset role; set role authenticated; select set_config('request.jwt.claim.sub','"+user+"',false)");
const submit=async m=>(await q(`select submit_challenge_proof('${challenge}','${m}') as result`))[0].result;
const judge=async(s,v='STOMPED')=>(await q(`select judge_challenge_submission('${s}','${v}') as result`))[0].result;
try{
await sql(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema extensions;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated,anon;
create function extensions.uuid_generate_v4() returns uuid language sql as $$select gen_random_uuid()$$;
`);
const schema=await readFile(new URL('./prior-qa-schema.sql',import.meta.url),'utf8');
// Storage is not being exercised by this engine; retain the exact application SQL and FK layout.
await sql(schema.split('\n').filter(l=>!l.includes('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"')&&!l.includes(' ON storage.objects ')&&!l.startsWith('INSERT INTO storage.buckets')).join('\n'));
await sql(`
create table public.spot_claim_submission_votes(user_id uuid);
create table public.bingo_cell_submission_votes(user_id uuid);
create table public.activity_feed(user_id uuid,activity_type text,title text,description text,xp_earned integer,media_id uuid);
`);
await sql(await readFile(new URL('./current-live-functions.sql',import.meta.url),'utf8'));
await sql('revoke execute on function public.judge_challenge_submission(uuid,text) from public,anon; grant execute on function public.judge_challenge_submission(uuid,text) to authenticated;');
for (const u of [a,...judges]) await sql(`insert into auth.users values ('${u}'); insert into profiles(id) values ('${u}')`);
await sql(`insert into challenges(id,trick,title,challenge_type,xp_reward) values ('${challenge}','Kickflip','Fixture', 'DAILY',50);
insert into media(id,user_id,type,url) values ('${media}','${a}','video','https://fixture.invalid/a.mp4'),('${otherMedia}','${judges[0]}','video','https://fixture.invalid/b.mp4'),('${image}','${a}','photo','https://fixture.invalid/a.png')`);
const prop=await readFile(new URL('./challenge-identity-proposal.sql',import.meta.url),'utf8');
if(process.env.PROOF_RED==='judge'){
 // Seed only the creator legacy identity to isolate the distinct voter FK failure.
 await sql(`insert into public.users values ('${a}')`);
}else if(process.env.PROOF_RED==='approval'){
 await sql(prop.replace(/alter table public.challenges[\s\S]*?;\ncommit;/,'commit;'));
}else if(!process.env.PROOF_RED) await sql(prop);
await as(a);
await assert.rejects(submit(otherMedia),/owned media proof not found/);
await assert.rejects(submit(image),/must be a video/);
const s=await submit(media);
assert.equal(s.status,'PENDING');
assert.equal((await q(`select status from challenge_submissions where id='${s.submission_id}'`))[0].status,'PENDING');
assert.deepEqual(await q("select completed,verified from challenge_completions"),[{completed:false,verified:false}]);
await assert.rejects(submit(media),/already have a pending submission/);
await assert.rejects(judge(s.submission_id),/cannot vote on your own/);
await as(judges[0]);
assert.deepEqual(await q("select completed,verified from challenge_completions"),[]);
const v=await judge(s.submission_id);
assert.equal(v.judge_xp,10); assert.equal(v.status,'PENDING');
await assert.rejects(judge(s.submission_id),/already voted/);
for(const u of judges.slice(1)){await as(u);await judge(s.submission_id);}
await as(a);
assert.deepEqual(await q("select completed,verified from challenge_completions"),[{completed:true,verified:true}]);
assert.deepEqual(await q(`select status,stomped_votes from challenge_submissions where id='${s.submission_id}'`),[{status:'APPROVED',stomped_votes:10}]);
await sql('reset role');
assert.deepEqual(await q(`select xp from profiles where id='${a}'`),[{xp:50}]);
assert.equal((await q("select count(*)::int as n from xp_reward_ledger where applied_at is not null"))[0].n,11);
assert.equal((await q("select count(*)::int as n from activity_feed where xp_earned=50"))[0].n,1);
assert.deepEqual(await q(`select completed_by,status from challenges where id='${challenge}'`),[{completed_by:a,status:'completed'}]);
await as(judges[0]); await assert.rejects(judge(s.submission_id),/no longer pending/);
await assert.rejects(q(`update challenge_submissions set status='APPROVED' where id='${s.submission_id}'`),/permission denied/);
await as('');
await assert.rejects(submit(media),/authentication required/);
console.log('PASS: profile-only submission, ownership and type denial, pending read-back, ten judges, duplicate and self-vote denial, verified completion, exact XP and applied ledgers, no client mutation');
}finally{await db.close()}
