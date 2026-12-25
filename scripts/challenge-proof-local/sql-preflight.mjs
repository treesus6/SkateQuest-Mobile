// Disposable in-memory PostgreSQL SQL-only preflight, NOT a Supabase API test.
// Auth and storage are minimal bootstrap stand-ins; Docker-backed smoke is separate.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const mod = process.env.PGLITE_MODULE;
assert(mod, 'PGLITE_MODULE must point to installed PGlite');
const { PGlite } = await import(pathToFileURL(mod).href);
const pg = new PGlite();
const fixture = new URL('./schema.sql', import.meta.url);
await pg.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema storage; create schema extensions;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth,storage,extensions to authenticated,anon,service_role;
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create function extensions.uuid_generate_v4() returns uuid language sql as $$select gen_random_uuid()$$;
`);
const sql = (await readFile(fixture,'utf8')).replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;', '-- UUID function shim for PGlite only');
await pg.exec(sql);
const u='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222', c='33333333-3333-4333-8333-333333333333', b='44444444-4444-4444-8444-444444444444', mission='55555555-5555-4555-8555-555555555555', mc='66666666-6666-4666-8666-666666666666';
await pg.exec(`
insert into auth.users values ('${u}'),('${other}');
insert into public.users values ('${u}'),('${other}');
insert into public.profiles(id) values ('${u}'),('${other}');
insert into challenges(id,trick,challenge_type,challenger_id) values ('${c}','Ollie','DAILY','${u}');
insert into challenges(id,trick,challenge_type,requirement_type) values ('${mc}','Ollie','DAILY','upload_clip');
insert into bounties(id,created_by,trick_name) values ('${b}','${other}','Ollie');
insert into user_missions(id,user_id,challenge_id,progress_target) values ('${mission}','${u}','${mc}',100);
set role authenticated;
select set_config('request.jwt.claim.sub','${u}',false);
`);
const row = (await pg.query("insert into media(user_id,type,url,file_size,trick_name) values ($1,'video','http://localhost/proof.mp4',123,'Ollie') returning id",[u])).rows[0];
let rr=await pg.query('select submit_challenge_proof($1,$2) r',[c,row.id]);assert.equal(rr.rows[0].r.status,'PENDING');
rr=await pg.query('select submit_bounty_claim($1,$2) r',[b,row.id]);assert.equal(rr.rows[0].r.status,'PENDING');
assert.deepEqual((await pg.query('select progress_current,status from user_missions where id=$1',[mission])).rows,[{progress_current:1,status:'active'}]);
assert.deepEqual((await pg.query('select completed,verified from challenge_completions where challenge_id=$1',[c])).rows,[{completed:false,verified:false}]);
assert.equal((await pg.query('select count(*)::integer n from xp_reward_ledger')).rows[0].n,0);
await pg.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);
await assert.rejects(pg.query('select submit_challenge_proof($1,$2)',[c,row.id]),/owned media proof not found/);
await assert.rejects(pg.query('select submit_bounty_claim($1,$2)',[b,row.id]),/owned media proof not found/);
await pg.close();
console.log('PASS SQL-only exact proof RPCs, actual mission trigger, RLS wrong owner and pending state (Auth/Storage stand-ins; NOT real API smoke)');
