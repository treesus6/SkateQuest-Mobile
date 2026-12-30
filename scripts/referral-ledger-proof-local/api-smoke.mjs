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
const [a,b,c]=await Promise.all([account(),account(),account()]);
const [owner,redeemer,stranger]=await Promise.all([login(a),login(b),login(c)]);
const create=(client,id,code,extra={})=>client.from('referrals').insert({referrer_id:id,referred_id:null,code,claimed:false,...extra}).select().single();
const redeem=(client,code,id)=>client.rpc('apply_referral_code',{p_code:code,p_user_id:id});
const stats=(client,id)=>client.rpc('get_referral_stats',{p_user_id:id});
const xp=async(id)=>ok(await service.from('profiles').select('xp,level').eq('id',id).single());
const row=ok(await create(owner,a.id,'SYNTHETIC'));
assert.deepEqual(ok(await stats(owner,a.id)),{total:1,claimed:0});
const failed=await redeem(redeemer,row.code,b.id);
assert.equal(failed.error?.code,'P0001');assert.match(failed.error.message,/No unapplied reward-ledger entry/);
assert.equal(ok(await owner.from('referrals').select('claimed').eq('id',row.id).single()).claimed,false);
assert.equal((await xp(a.id)).xp,0);assert.equal((await xp(b.id)).xp,0);
console.log('PASS baseline real Auth/PostgREST redemption fails with absent ledger and rolls back claim/XP');
execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./referral-ledger-proposal.sql',import.meta.url))],{stdio:'inherit'});
assert.equal(ok(await redeem(owner,row.code,a.id)).success,false);
assert.equal(ok(await redeem(redeemer,row.code,c.id)).success,false);
assert.deepEqual(ok(await stranger.from('referrals').select('id')),[]);
assert.ok((await stats(stranger,a.id)).error);
assert.ok((await redeem(anon,row.code,b.id)).error);
assert.ok((await anon.rpc('increment_user_xp',{p_user_id:a.id,p_xp_amount:500})).error);
assert.ok((await owner.rpc('increment_user_xp',{p_user_id:a.id,p_xp_amount:500})).error);
assert.ok((await owner.from('profiles').update({xp:9999}).eq('id',a.id)).error);
assert.ok((await create(owner,a.id,'FORGED',{referred_id:b.id,claimed:true})).error);
assert.ok((await create(stranger,a.id,'SPOOF')).error);
assert.deepEqual(ok(await owner.from('referrals').update({claimed:true,referred_id:b.id}).eq('id',row.id).select('id')),[]);
console.log('PASS self/spoof/anonymous redemption, forged writes and direct XP mutation denied');
const outcomes=await Promise.all([redeem(redeemer,row.code,b.id),redeem(stranger,row.code,c.id)]);
const wins=outcomes.map(ok).map(r=>r.success);assert.equal(wins.filter(Boolean).length,1);
const winner=wins[0]?b:c, loser=wins[0]?c:b;
assert.equal((await xp(a.id)).xp,500);assert.equal((await xp(winner.id)).xp,250);assert.equal((await xp(loser.id)).xp,0);
const ledger=ok(await service.from('xp_reward_ledger').select('user_id,reward_key,source,xp_amount,applied_at'));
assert.equal(ledger.length,2);assert.ok(ledger.every(r=>r.applied_at));
assert.ok(ledger.some(r=>r.user_id===a.id&&r.reward_key==='referral:'+row.id+':recruiter'&&r.xp_amount===500));
assert.ok(ledger.some(r=>r.user_id===winner.id&&r.reward_key==='referral:'+row.id+':new_user'&&r.xp_amount===250));
assert.deepEqual(ok(await owner.from('referrals').update({claimed:false,referred_id:null}).eq('id',row.id).select('id')),[]);
assert.deepEqual(ok(await owner.from('referrals').delete().eq('id',row.id).select('id')),[]);
assert.equal(ok(await redeem(redeemer,row.code,b.id)).success,false);
assert.equal(ok(await redeem(stranger,row.code,c.id)).success,false);
console.log('PASS concurrent redemption of same code: one winner, exact 500/250 XP, two applied reward keys, duplicate/reset/delete denied');
ok(await owner.auth.signOut());const fresh=await login(a),freshWinner=await login(winner);
assert.deepEqual(ok(await stats(fresh,a.id)),{total:1,claimed:1});
assert.equal(ok(await freshWinner.from('referrals').select('referred_id,claimed').eq('id',row.id).single()).referred_id,winner.id);
const newCode=ok(await create(fresh,a.id,'NEW_CODE'));assert.equal(newCode.claimed,false);
assert.deepEqual(ok(await stats(fresh,a.id)),{total:2,claimed:1});
assert.equal(ok(await fresh.from('xp_reward_ledger').select('id')).length,1);
console.log('PASS fresh login persistence, participant readback, owner stats, legacy create/read, own ledger only');
// Both versions run only against the disposable stack. Reset just the fixture's
// proposal policies between applications, not the production policy or grants.
const apply = (file) => {
  execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','-c',
    'drop policy if exists referrals_participants_read on public.referrals; drop policy if exists referrals_create_unclaimed on public.referrals;'],{stdio:'inherit'});
  execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','-f',fileURLToPath(new URL(file,import.meta.url))],{stdio:'inherit'});
};
const ledgerFor=async(actor)=>ok(await service.from('xp_reward_ledger')
  .select('reward_key,source,xp_amount,applied_at').eq('user_id',actor.id));
const makePair=async(code)=>{
  const [recruiter,newUser]=await Promise.all([account(),account()]);
  const [recruiterClient,newUserClient]=await Promise.all([login(recruiter),login(newUser)]);
  const referral=ok(await create(recruiterClient,recruiter.id,code));
  return {recruiter,newUser,recruiterClient,newUserClient,referral};
};
const pendingKey='fixture:unrelated-pending';
const seedPending=async(pair,amount)=>ok(await service.from('xp_reward_ledger').insert({
  user_id:pair.newUser.id,reward_key:pendingKey,source:'fixture',xp_amount:amount,
  created_at:new Date(Date.now()+86400000).toISOString()
}));
const claimPair=(p)=>redeem(p.newUserClient,p.referral.code,p.newUser.id);
const refKey=(p,suffix)=>'referral:'+p.referral.id+':'+suffix;
const seedConflict=async(p)=>ok(await service.from('xp_reward_ledger').insert({
  user_id:p.recruiter.id,reward_key:refKey(p,'recruiter'),source:'referral_recruiter',
  xp_amount:500,applied_at:new Date().toISOString()
}));
apply('./prior-proposal-reproduction.sql');
const red=await makePair('PENDING_RED');
await seedPending(red,250);
assert.equal(ok(await claimPair(red)).success,true);
const wrong=await ledgerFor(red.newUser);
assert.ok(wrong.find(r=>r.reward_key===pendingKey)?.applied_at);
assert.equal(wrong.find(r=>r.reward_key===refKey(red,'new_user'))?.applied_at,null);
assert.equal((await xp(red.newUser.id)).xp,250);
console.log('REPRODUCED prior proposal: wrong pending credit consumed and exact referral credit remains unapplied');
const redConflict=await makePair('CONFLICT_RED');
await seedConflict(redConflict);
assert.equal(ok(await claimPair(redConflict)).success,true);
assert.equal((await xp(redConflict.recruiter.id)).xp,0);
console.log('REPRODUCED prior proposal: existing exact key skips recruiter XP but RPC reports success');

apply('./referral-ledger-proposal.sql');
const green=await makePair('PENDING_GREEN');
await seedPending(green,250);
const result=await claimPair(green);
assert.equal(result.error?.code,'P0001');
assert.match(result.error.message,/Referral reward ledger does not match the claim/);
assert.equal((await xp(green.recruiter.id)).xp,0);
assert.equal((await xp(green.newUser.id)).xp,0);
assert.deepEqual(await ledgerFor(green.recruiter),[]);
assert.deepEqual(await ledgerFor(green.newUser),[{reward_key:pendingKey,source:'fixture',xp_amount:250,applied_at:null}]);
assert.deepEqual(ok(await green.recruiterClient.from('referrals').select('claimed,referred_id').eq('id',green.referral.id).single()),{claimed:false,referred_id:null});
console.log('PASS hardened proposal: second reward mismatch rolls back both rewards and claim, preserves unrelated pending credit');
const greenConflict=await makePair('CONFLICT_GREEN');
await seedConflict(greenConflict);
const conflictBefore=await ledgerFor(greenConflict.recruiter);
const conflictResult=await claimPair(greenConflict);
assert.equal(conflictResult.error?.code,'P0001');
assert.match(conflictResult.error.message,/Referral reward ledger does not match the claim/);
assert.equal((await xp(greenConflict.recruiter.id)).xp,0);
assert.equal((await xp(greenConflict.newUser.id)).xp,0);
assert.deepEqual(await ledgerFor(greenConflict.recruiter),conflictBefore);
assert.deepEqual(await ledgerFor(greenConflict.newUser),[]);
assert.deepEqual(ok(await greenConflict.recruiterClient.from('referrals').select('claimed,referred_id').eq('id',greenConflict.referral.id).single()),{claimed:false,referred_id:null});
console.log('PASS hardened proposal: conflicting exact key rolls back both rewards and claim');
console.log('PASS actual disposable Supabase referral ledger proof');
