import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db=new PGlite();
const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
const id1='aaaaaaaa-0000-4000-8000-000000000001',id2='aaaaaaaa-0000-4000-8000-000000000002';
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role bypassrls; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema auth to public; grant execute on function auth.uid() to public;`);
await db.exec(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
for(const uid of [a,b]) {
  await db.query('insert into auth.users values($1)',[uid]);
  await db.query('insert into public.profiles values($1)',[uid]);
}
for(const [id,uid] of [[id1,a],[id2,b]]) await db.query("insert into public.notifications(id,user_id,type,title,body) values($1,$2,'system','synthetic','synthetic')",[id,uid]);
const set=async(role,uid='')=>{assert(['anon','authenticated'].includes(role)); await db.exec('reset role');await db.exec('set role '+role);await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);};
const del=id=>db.query('delete from notifications where id=$1 returning id',[id]);
const read=()=>db.query('select id from notifications order by id');
await set('authenticated',a);
await assert.rejects(()=>del(id1),e=>e.code==='42501');
assert.deepEqual((await read()).rows,[{id:id1}]);
console.log('RED: real PostgreSQL owner DELETE denied with deployed-equivalent ACL (42501).');
await db.exec('reset role');
await db.exec(await readFile(new URL('./delete-grant-proposal.sql',import.meta.url),'utf8'));
const grant=(await db.query("select has_table_privilege('authenticated','public.notifications','DELETE') as authenticated,has_table_privilege('anon','public.notifications','DELETE') as anon")).rows[0];
assert.deepEqual(grant,{authenticated:true,anon:false});
await set('authenticated',a);
assert.deepEqual((await del(id2)).rows,[]); // existing RLS still hides other owner
assert.deepEqual((await del(id1)).rows,[{id:id1}]);
await db.exec('reset role');
await db.exec('discard all');
await set('authenticated',a);
assert.deepEqual((await read()).rows,[]); // persistence across renewed claims
await set('anon');
await assert.rejects(()=>del(id2), e=>e.code==='42501');
assert.deepEqual((await read()).rows,[]);
await set('authenticated',b);
assert.deepEqual((await read()).rows,[{id:id2}]);
console.log('GREEN: own DELETE returns row and persists; cross-owner deletion zero rows, anon denied, second user unaffected. No permission changes beyond authenticated DELETE.');
await db.close();
