// Real Supabase Auth + PostgREST. Synthetic data only, no mobile/browser UI claim.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const api=new URL(process.env.API_URL), db=new URL(process.env.DB_URL);
assert(api.origin==='http://127.0.0.1:54321'&&api.pathname==='/');
assert(db.hostname==='127.0.0.1'&&db.port==='54322'&&['postgres:','postgresql:'].includes(db.protocol));
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const fresh=()=>createClient(api.origin,process.env.ANON_KEY,opts);
const must=(label,r)=>{assert.equal(r.error,null,label+': '+(r.error?.code||'')+' '+(r.error?.message||''));return r.data;};
async function login(u){const c=fresh();const s=must('sign in',await c.auth.signInWithPassword({email:u.email,password:u.password}));assert.equal(s.user.id,u.id);return c;}
async function makeUser(){const email=randomUUID()+'@example.invalid',password='SqQa!'+randomUUID();const u=must('create synthetic account',await admin.auth.admin.createUser({email,password,email_confirm:true})).user;const who={id:u.id,email,password};const c=await login(who);must('create own profile',await c.from('profiles').insert({id:u.id,is_public:true}));return {...who,c};}
const a=await makeUser(), b=await makeUser(), c=await makeUser();
const spot=(client)=>client.from('live_checkins').select('user_id,latitude,longitude,message,expires_at').eq('user_id',a.id);
const cruising=(client)=>client.from('skating_now').select('user_id,started_at,expires_at').eq('user_id',a.id);
const spotRows=async client=>must('read spot',await spot(client));
const cruisingRows=async client=>must('read cruising',await cruising(client));
const privacy=async is_public=>{const rows=must('update own visibility',await a.c.from('profiles').update({is_public}).eq('id',a.id).select('is_public'));assert.deepEqual(rows,[{is_public}]);};
const block=async(x,y)=>must('seed synthetic block',await admin.from('blocked_users').insert({user_id:x.id,blocked_user_id:y.id}));
const unblock=async(x,y)=>must('remove synthetic block',await admin.from('blocked_users').delete().eq('user_id',x.id).eq('blocked_user_id',y.id));
must('seed synthetic check-in',await admin.from('live_checkins').insert({user_id:a.id,park_name:'QA fixture',latitude:0,longitude:0,message:'synthetic fixture'}));
assert.equal((await spotRows(b.c)).length,1);
await privacy(false);
const leaked=await spotRows(b.c);
assert.equal(leaked.length,1,'expected baseline policy to expose private synthetic spot');
assert.equal(leaked[0].message,'synthetic fixture');
console.log('EXPECTED RED: real Auth/PostgREST peer can read private synthetic spot coordinates/message under existing policy.');
execFileSync('psql',[process.env.DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',fileURLToPath(new URL('./spot-read-policy-proposal.sql',import.meta.url))],{stdio:'inherit'});
assert.equal((await spotRows(b.c)).length,0);
assert.equal((await spotRows(a.c)).length,1);
await privacy(true);
assert.equal((await spotRows(b.c)).length,1);
for(const [x,y] of [[a,b],[b,a]]){await block(x,y);assert.equal((await spotRows(b.c)).length,0);assert.equal((await spotRows(c.c)).length,1);await unblock(x,y);}
assert.equal((await spotRows(fresh())).length,0);
console.log('PASS: private spot owner-only, both block directions, public unrelated peer and anonymous denial.');
const denied=await fresh().rpc('start_skating_now');assert(denied.error);
must('start cruising',await a.c.rpc('start_skating_now'));
must('renew cruising',await a.c.rpc('start_skating_now'));
const [row]=await cruisingRows(a.c);assert(row);assert.equal(new Date(row.expires_at)-new Date(row.started_at),3600000);
assert.equal((await spotRows(a.c)).filter(s=>new Date(s.expires_at)>new Date()).length,0);
assert.equal((await cruisingRows(b.c)).length,1);
const removed=must('peer cannot stop',await b.c.from('skating_now').delete().eq('user_id',a.id).select('user_id'));assert.equal(removed.length,0);
await privacy(false);assert.equal((await cruisingRows(b.c)).length,0);await privacy(true);
for(const [x,y] of [[a,b],[b,a]]){await block(x,y);assert.equal((await cruisingRows(b.c)).length,0);await unblock(x,y);}
const newA=await login(a);
assert.deepEqual(await cruisingRows(newA),[row]);
const stopped=must('owner stop',await newA.from('skating_now').delete().eq('user_id',a.id).select('user_id'));assert.equal(stopped.length,1);
assert.equal((await cruisingRows(await login(a))).length,0);
must('restart cruising',await newA.rpc('start_skating_now'));
must('seed next synthetic verified spot',await admin.from('live_checkins').insert({user_id:a.id,park_name:'QA next spot'}));
assert.equal((await cruisingRows(await login(a))).length,0);
assert.equal((await spotRows(b.c)).length,2);
console.log('PASS: actual Auth/RPC/PostgREST start, renew, expiry, peer stop denied, private/block safety, fresh login, owner stop and server mode switch; own and public history preserved.');
