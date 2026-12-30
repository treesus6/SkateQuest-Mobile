// Real local Auth + PostgREST, synthetic identities. No hosted DB.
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
const service=client(SERVICE_ROLE_KEY), anon=client();
const ok=({data,error})=>{assert.ifError(error);return data;};
async function login(account){const c=client();ok(await c.auth.signInWithPassword({email:account.email,password:account.password}));return c;}
async function account(){const email=randomUUID()+'@example.test',password=randomUUID()+'Aa1!';const {user}=ok(await service.auth.admin.createUser({email,password,email_confirm:true}));ok(await service.from('profiles').insert({id:user.id}));return {id:user.id,email,password};}

const [a,b]=await Promise.all([account(),account()]);
const [user,other]=await Promise.all([login(a),login(b)]);
const now=Date.now(),hour=3600000,day=24*hour;
const event=async(name,mult,start=-hour,end=10*day)=>ok(await service.from('seasonal_events').insert({name,start_date:new Date(now+start).toISOString(),end_date:new Date(now+end).toISOString(),rewards:{xp_multiplier:mult}}).select('id').single()).id;
const [normal,large,zero,expired,future,legacy,conflict]=await Promise.all([
 event('normal',2),event('large',24),event('zero',0),event('expired',1,-3*day,-2*day),event('future',1,day,2*day),event('legacy',1),event('conflicting prior ledger',1)
]);
const claim=(c,id)=>c.rpc('claim_seasonal_reward',{p_event_id:id});
const claims=(c)=>c.from('seasonal_reward_claims').select('user_id,event_id,claim_date,day_number,xp_awarded');
const xp=async(id)=>ok(await service.from('profiles').select('xp').eq('id',id).single()).xp;
assert.equal(ok(await user.from('seasonal_events').select('id')).length,7);
assert.deepEqual(ok(await anon.from('seasonal_events').select('id')),[]);
const legacyRow=ok(await service.from('seasonal_reward_claims').insert({user_id:a.id,event_id:legacy,day_number:1,xp_awarded:25}).select('claim_date').single());
const failed=await claim(user,normal);assert.equal(failed.error?.code,'P0001');assert.match(failed.error.message,/No unapplied reward-ledger entry/);
assert.equal(ok(await claims(user)).length,1);assert.equal(await xp(a.id),0);
console.log('PASS baseline actual Auth/PostgREST missing ledger failure rolls back claim and XP');
execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./seasonal-ledger-proposal.sql',import.meta.url))],{stdio:'inherit'});
assert.deepEqual(ok(await claim(user,expired)),{error:'inactive event'});
assert.deepEqual(ok(await claim(user,future)),{error:'inactive event'});
assert.deepEqual(ok(await claim(user,legacy)),{claimed:false,day_number:1});
const races=await Promise.all([claim(user,normal),claim(user,normal)]);const results=races.map(ok);
assert.equal(results.filter(x=>x.claimed).length,1);assert.deepEqual(results.find(x=>x.claimed),{claimed:true,day_number:1,xp_awarded:50});
assert.deepEqual(ok(await claim(user,large)),{claimed:true,day_number:1,xp_awarded:600});
assert.deepEqual(ok(await claim(user,zero)),{claimed:true,day_number:1,xp_awarded:0});
assert.equal(await xp(a.id),650);
assert.equal(ok(await claims(user)).length,4);
assert.deepEqual(ok(await claims(other)),[]);
assert.deepEqual(ok(await claim(other,normal)),{claimed:true,day_number:1,xp_awarded:50});
assert.equal(await xp(b.id),50);
assert.equal(ok(await claims(user)).length,4);
console.log('PASS active window, duplicate/concurrent same day, legacy, 50 XP, 600 XP and zero XP, other account isolated');
const ledger=ok(await service.from('xp_reward_ledger').select('user_id,reward_key,xp_amount,applied_at'));
assert.equal(ledger.length,4);assert.ok(ledger.every(r=>r.applied_at));
assert.deepEqual(ledger.map(r=>r.xp_amount).sort((a,b)=>a-b),[50,50,100,500]);
assert.ok(ledger.some(r=>r.user_id===a.id&&r.reward_key==='seasonal:'+large+':'+legacyRow.claim_date+':1'&&r.xp_amount===500));
assert.ok(ledger.some(r=>r.user_id===a.id&&r.reward_key==='seasonal:'+large+':'+legacyRow.claim_date+':2'&&r.xp_amount===100));
assert.ok((await claim(anon,normal)).error);
assert.ok((await user.from('seasonal_reward_claims').insert({user_id:a.id,event_id:future,day_number:1,xp_awarded:999})).error);
assert.ok((await user.from('seasonal_reward_claims').insert({user_id:b.id,event_id:future,day_number:1,xp_awarded:999})).error);
assert.deepEqual(ok(await user.from('seasonal_reward_claims').update({xp_awarded:999}).eq('event_id',normal).select('id')),[]);
assert.ok((await user.from('profiles').update({xp:9999}).eq('id',a.id)).error);
assert.ok((await user.rpc('increment_user_xp',{p_user_id:a.id,p_xp_amount:50})).error);
console.log('PASS four applied ledger chunks, anonymous and forged claim/direct XP denial');
ok(await service.from('xp_reward_ledger').insert({user_id:a.id,reward_key:'seasonal:'+conflict+':'+legacyRow.claim_date,source:'seasonal_reward',xp_amount:25,applied_at:new Date().toISOString()}));
const mismatch=await claim(user,conflict);assert.equal(mismatch.error?.code,'P0001');assert.match(mismatch.error.message,/Seasonal reward ledger does not match the claim/);
assert.equal(ok(await claims(user)).length,4);assert.equal(await xp(a.id),650);
ok(await user.auth.signOut());const fresh=await login(a);
const restored=ok(await claims(fresh));assert.equal(restored.length,4);assert.equal(restored.find(r=>r.event_id===large).xp_awarded,600);
assert.equal(ok(await fresh.from('profiles').select('xp').eq('id',a.id).single()).xp,650);
assert.equal(ok(await fresh.from('xp_reward_ledger').select('id')).length,4);
console.log('PASS conflicting historical ledger rolls back new claim; fresh login shows own claims and XP');
// A later-dated unrelated pending credit can be selected by the shared amount-only
// increment helper. Reproduce with the exact prior proposal, then require rollback
// under the hardened proposal, without altering the helper or production data.
const [priorActor, hardenedActor] = await Promise.all([account(), account()]);
const [priorUser, hardenedUser] = await Promise.all([login(priorActor), login(hardenedActor)]);
const competing = await event('competing pending reward', 24);
const competingKey = 'fixture:unrelated-pending';
const seedPending = async (actor) => ok(await service.from('xp_reward_ledger').insert({
  user_id: actor.id, reward_key: competingKey, source: 'fixture',
  xp_amount: 500, created_at: new Date(Date.now() + day).toISOString()
}));
const readLedger = async (actor) => ok(await service.from('xp_reward_ledger')
  .select('reward_key,xp_amount,applied_at').eq('user_id',actor.id));
const apply = (file) => execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','-f',fileURLToPath(new URL(file,import.meta.url))],{stdio:'inherit'});
await seedPending(priorActor);
apply('./prior-proposal-reproduction.sql');
assert.deepEqual(ok(await claim(priorUser,competing)),{claimed:true,day_number:1,xp_awarded:600});
const wrong = await readLedger(priorActor);
assert.equal(await xp(priorActor.id),600);
assert.equal(ok(await claims(priorUser)).length,1);
assert.ok(wrong.find(r=>r.reward_key===competingKey)?.applied_at);
assert.equal(wrong.find(r=>r.reward_key.startsWith('seasonal:')&&r.xp_amount===500)?.applied_at,null);
console.log('REPRODUCED prior proposal: 600 XP claim reports success but consumes unrelated pending 500 XP and leaves exact seasonal 500 XP unapplied');

apply('./seasonal-ledger-proposal.sql');
await seedPending(hardenedActor);
const rejected = await claim(hardenedUser,competing);
assert.equal(rejected.error?.code,'P0001');
assert.match(rejected.error.message,/Seasonal reward ledger does not match the claim/);
assert.equal(await xp(hardenedActor.id),0);
assert.deepEqual(ok(await claims(hardenedUser)),[]);
assert.deepEqual(await readLedger(hardenedActor),[{reward_key:competingKey,xp_amount:500,applied_at:null}]);
console.log('PASS hardened proposal: unrelated pending credit, new claim, XP and seasonal ledger all preserved by rollback');
console.log('PASS actual disposable Supabase seasonal reward proof');
