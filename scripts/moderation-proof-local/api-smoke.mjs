// Actual local Supabase Auth and PostgREST. Synthetic accounts only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const {API_URL,DB_URL,ANON_KEY,SERVICE_ROLE_KEY}=process.env;
assert.equal(new URL(API_URL).origin,'http://127.0.0.1:54321');
assert.equal(new URL(DB_URL).hostname,'127.0.0.1');
assert.equal(new URL(DB_URL).port,'54322');
const client=(key=ANON_KEY)=>createClient(API_URL,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const service=client(SERVICE_ROLE_KEY);
const ok=({data,error})=>{assert.ifError(error);return data;};
const deny=async (promise,label,code='42501')=>{
 const {error}=await promise;assert.equal(error?.code,code,label);console.log('PASS denied:',label);
};
async function login(account){
 const c=client();ok(await c.auth.signInWithPassword({email:account.email,password:account.password}));return c;
}
async function account(role='user',claimed='user'){
 const email=randomUUID()+'@example.test',password=randomUUID()+'Aa1!';
 const {user}=ok(await service.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role},user_metadata:{role:claimed}}));
 ok(await service.from('profiles').insert({id:user.id}));
 return {id:user.id,email,password};
}
const [a,b,m,f]=await Promise.all([account(),account(),account('admin'),account('user','admin')]);
const [reporter,subject,moderator,forged]=await Promise.all([login(a),login(b),login(m),login(f)]);
const report=(extra={})=>({reporter_id:a.id,reported_user_id:b.id,report_type:'spam',reason:'synthetic report',...extra});
const table=c=>c.from('user_reports');
const insert=(c,extra={})=>table(c).insert(report(extra)).select('id,status,moderator_id,moderator_notes,reviewed_at').single();
const rpc=(c,extra={})=>c.rpc('report_user',{p_reporter_id:a.id,p_reported_user_id:f.id,p_report_type:'abuse',p_reason:'synthetic RPC',p_context:null,p_context_id:null,...extra});
const historical=ok(await insert(reporter,{reporter_id:a.id,reported_user_id:b.id,status:'reviewed',moderator_id:m.id,moderator_notes:'synthetic historical note'}));
assert.equal(historical.status,'reviewed');assert.equal(historical.moderator_id,m.id);
console.log('PASS baseline reproduction: authenticated direct INSERT can bypass pending queue and select moderator fields');
execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',fileURLToPath(new URL('./insert-policy-proposal.sql',import.meta.url))],{stdio:'inherit'});
for(const status of ['reviewed','dismissed','resolved',null]) await deny(insert(reporter,{status}),'caller-selected status '+status);
for(const [field,value] of Object.entries({moderator_id:m.id,moderator_notes:'fake',reviewed_at:new Date().toISOString()})) await deny(insert(reporter,{[field]:value}),field);
await deny(insert(reporter,{reported_user_id:a.id}),'self report');
await deny(insert(reporter,{reporter_id:f.id}),'spoof reporter');
const direct=ok(await insert(reporter));assert.deepEqual(direct,{id:direct.id,status:'pending',moderator_id:null,moderator_notes:null,reviewed_at:null});
console.log('PASS legacy direct insert with defaults');
const id=ok(await rpc(reporter));assert.equal(ok(await rpc(reporter)),id);
assert.equal(ok(await table(reporter).select('status').eq('id',id).single()).status,'pending');
await deny(rpc(reporter,{p_reported_user_id:a.id}),'RPC self report','P0001');
await deny(rpc(reporter,{p_reporter_id:f.id}),'RPC spoof','P0001');
console.log('PASS authenticated six-argument RPC pending insert and dedupe');
assert.deepEqual(ok(await table(forged).update({status:'dismissed'}).eq('id',id).select('id')),[]);
assert.deepEqual(ok(await table(forged).select('id').eq('id',historical.id)),[]);
assert.deepEqual(ok(await table(reporter).update({status:'dismissed'}).eq('id',id).select('id')),[]);
console.log('PASS ordinary reporter and forged user_metadata admin cannot moderate');
const anonymous=client();await deny(insert(anonymous),'anonymous direct insert');
const deniedRpc=await rpc(anonymous);assert.ok(deniedRpc.error);console.log('PASS denied: anonymous RPC ('+deniedRpc.error.code+')');
assert.deepEqual(ok(await table(anonymous).select('id')),[]);
const pending=ok(await table(moderator).select('id').eq('status','pending'));assert.ok(pending.some(row=>row.id===id));
const reviewed=ok(await table(moderator).update({status:'reviewed',moderator_id:m.id,reviewed_at:new Date().toISOString()}).eq('id',id).eq('status','pending').select('id,status,moderator_id').single());
assert.deepEqual(reviewed,{id,status:'reviewed',moderator_id:m.id});
ok(await reporter.auth.signOut());const fresh=await login(a);
assert.equal(ok(await table(fresh).select('status').eq('id',id).single()).status,'reviewed');
assert.deepEqual(ok(await table(moderator).select('status,moderator_notes').eq('id',historical.id).single()),{status:'reviewed',moderator_notes:'synthetic historical note'});
console.log('PASS admin pending queue, review persisted after fresh reporter login, historical row unchanged');
const disclosed=ok(await table(subject).select('reporter_id,moderator_notes').eq('id',historical.id).single());assert.equal(disclosed.reporter_id,a.id);assert.equal(disclosed.moderator_notes,'synthetic historical note');
console.log('OBSERVED existing subject SELECT disclosure of synthetic reporter identity and moderator notes; unchanged by proposal, privacy decision still required');
console.log('PASS actual disposable Supabase Auth/PostgREST moderation policy proof');
