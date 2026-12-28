import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const api=new URL(process.env.API_URL||'');
assert.equal(api.origin,'http://127.0.0.1:54321');assert.equal(api.pathname,'/');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const ok=r=>{assert.ifError(r.error);return r.data;};
const file=process.env.FIXTURE_STATE;assert(file.startsWith('/tmp/skq-proof-android-local-'));
const stage=process.argv[2], evidence=process.env.EVIDENCE_DIR;
async function account(username,role='user'){
 const suffix=randomUUID().replaceAll('-','').slice(0,16),email='sq'+suffix+'@example.invalid',password='SqProofQA42'+suffix;
 const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role}}));
 ok(await admin.from('profiles').insert({id:user.id,username,display_name:username}));
 return {id:user.id,email,password,username};
}
async function login(a){
 const c=createClient(api.origin,process.env.ANON_KEY,opts);const session=ok(await c.auth.signInWithPassword({email:a.email,password:a.password}));assert.equal(session.user.id,a.id);return c;
}
if(stage==='seed'){
 const owner=await account('sq_native_recruiter'),peer=await account('sq_native_redeemer');
 await writeFile(file,JSON.stringify({owner,peer}),{mode:0o600,flag:'wx'});
 console.log('Seeded synthetic Auth accounts and profiles only; no referral codes or rewards.');
}else{
 const state=JSON.parse(await readFile(file,'utf8')), {owner,peer}=state;
 const [a,b]=await Promise.all([login(owner),login(peer)]);
 if(stage==='redeem'){
   const result=ok(await b.rpc('apply_referral_code',{p_code:'NATIVEQA55',p_user_id:peer.id}));
   assert.equal(result.success,true);
   console.log('Authenticated local API redemption by peer (not Android signup UI).');
 }
 const fields='id,referrer_id,referred_id,code,claimed';
 const codes=ok(await a.from('referrals').select(fields));
 const peerCodes=ok(await b.from('referrals').select(fields));
 const stats=ok(await a.rpc('get_referral_stats',{p_user_id:owner.id}));
 const xpA=ok(await a.from('profiles').select('xp,level').eq('id',owner.id).single());
 const xpB=ok(await b.from('profiles').select('xp,level').eq('id',peer.id).single());
 const ledgerA=ok(await a.from('xp_reward_ledger').select('reward_key,source,xp_amount,applied_at'));
 const ledgerB=ok(await b.from('xp_reward_ledger').select('reward_key,source,xp_amount,applied_at'));
 if(stage!=='diagnostic'){
   const claimed=['redeem','relaunch','peer-home'].includes(stage);
   if(stage==='before')assert.deepEqual(codes,[]);
   else {
     assert.equal(codes.length,1);assert.equal(codes[0].code,'NATIVEQA55');
     assert.equal(codes[0].referrer_id,owner.id);assert.equal(codes[0].claimed,claimed);
     assert.equal(codes[0].referred_id,claimed?peer.id:null);
   }
   assert.deepEqual(peerCodes,claimed?codes:[]);
   assert.deepEqual(stats,{total:stage==='before'?0:1,claimed:claimed?1:0});
   assert.equal(xpA.xp,claimed?500:0);assert.equal(xpB.xp,claimed?250:0);
   assert.equal(ledgerA.length,claimed?1:0);assert.equal(ledgerB.length,claimed?1:0);
   if(claimed){
     assert.equal(ledgerA[0].reward_key,'referral:'+codes[0].id+':recruiter');assert.equal(ledgerA[0].xp_amount,500);
     assert.equal(ledgerB[0].reward_key,'referral:'+codes[0].id+':new_user');assert.equal(ledgerB[0].xp_amount,250);
     assert.ok(ledgerA[0].applied_at&&ledgerB[0].applied_at);
   }
 }
 await writeFile(join(evidence,stage+'.json'),JSON.stringify({stage,codes,peerCodes,stats,xpA,xpB,ledgerA,ledgerB},null,2));
 console.log('PASS separate real Auth referral readback '+stage+' code count '+codes.length);
}
