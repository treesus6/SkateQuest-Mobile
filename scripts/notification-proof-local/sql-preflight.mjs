import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
const nid = n => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12,'0');
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role bypassrls; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema auth to public; grant execute on function auth.uid() to public;`);
await db.exec(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
for(const uid of [a,b]) {
  await db.query('insert into auth.users values($1)',[uid]);
  await db.query('insert into public.profiles values($1)',[uid]);
}
for(const [i,uid,read] of [[1,a,false],[2,a,null],[3,a,true],[4,b,false],[5,b,null]]) {
  await db.query("insert into public.notifications(id,user_id,type,title,body,read) values($1,$2,'system','synthetic','synthetic',$3)",[nid(i),uid,read]);
}
const set = async uid => {
  await db.exec('reset role; set role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
};
const list = async () => (await db.query('select id,read from notifications order by id')).rows;
const count = async uid => Number((await db.query('select count(*) as n from notifications where user_id=$1 and read is not true',[uid])).rows[0].n);
await set(a);
assert.equal((await list()).length,3);
assert.equal(await count(a),2);
assert.deepEqual((await db.query('update notifications set read=true where id=$1 returning id,read',[nid(4)])).rows,[]);
assert.deepEqual((await db.query('update notifications set read=true where id=$1 returning id,read',[nid(1)])).rows,[{id:nid(1),read:true}]);
assert.equal(await count(a),1);
assert.deepEqual((await db.query('update notifications set read=true where user_id=$1 and read is not true returning id,read',[a])).rows,[{id:nid(2),read:true}]);
assert.equal(await count(a),0);
await db.exec('reset role');
await db.exec('discard all');
await set(a);
assert((await list()).every(row=>row.read===true));
await set(b);
assert.equal((await list()).length,2);
assert.equal(await count(b),2);
console.log('PASS: PostgreSQL canonical true/false/null, owner RLS, write return, fresh role/session claims, other-account state intact (PGlite; not GoTrue/PostgREST)');
await db.close();
