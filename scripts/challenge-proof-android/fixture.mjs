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
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function credentials(username){
 const suffix=randomUUID().replaceAll('-','').slice(0,12);
 const name=username||'sq'+suffix;
 return {username:name,email:name+'@example.com',password:'SqProofQA42'+suffix};
}
async function login(a){
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 const session=ok(await c.auth.signInWithPassword({email:a.email,password:a.password}));
 assert.equal(session.user.id,a.id);return c;
}
async function findPeer(peer){
 const {users}=ok(await admin.auth.admin.listUsers({page:1,perPage:100}));
 const matches=users.filter(u=>u.email===peer.email);
 assert(matches.length<=1,'Duplicate synthetic signup');
 return matches[0];
}
async function confirmMail(peer){
 // Only runner-local SMTP and GoTrue verification; never follow redirect or print tokens.
 const base='http://127.0.0.1:54324';
 let message;
 for(let i=0;i<20;i++){
   const response=await fetch(base+'/api/v1/messages');assert(response.ok,'Local Mailpit unavailable');
   const data=await response.json();
   const matches=(data.messages||[]).filter(m=>(m.To||[]).some(x=>x.Address===peer.email));
   assert(matches.length<=1,'Ambiguous confirmation message');
   if(matches.length===1){message=matches[0];break;}
   await sleep(500);
 }
 assert(message,'No local confirmation email');
 const res=await fetch(base+'/api/v1/message/'+encodeURIComponent(message.ID));assert(res.ok,'Cannot read local message');
 const msg=await res.json();
 const links=[...(String(msg.HTML||'')+' '+String(msg.Text||'')).matchAll(/https?:\/\/[^\s<>"']+/g)].map(m=>m[0].replaceAll('&amp;','&'));
 const allowed=[...new Set(links)].filter(l=>{try{const u=new URL(l);return ['http://127.0.0.1:54321','http://localhost:54321'].includes(u.origin)&&u.pathname==='/auth/v1/verify'&&u.searchParams.get('type')==='signup'&&u.searchParams.has('token');}catch{return false;}});
 assert(allowed.length===1,'Missing or ambiguous local signup verification link');
 const local=new URL(allowed[0]);local.hostname='127.0.0.1';
 const confirmation=await fetch(local,{redirect:'manual'});assert([200,302,303].includes(confirmation.status),'Local signup confirmation failed');
 console.log('PASS captured actual local Auth email and consumed verification link (redirect not followed)');
}
if(stage==='seed'){
 const owner=credentials('sq_native_recruiter'),peer=credentials();
 const {user}=ok(await admin.auth.admin.createUser({email:owner.email,password:owner.password,email_confirm:true,user_metadata:{username:owner.username}}));
 owner.id=user.id;
 const profile=ok(await admin.from('profiles').select('username,xp').eq('id',owner.id).single());assert.deepEqual(profile,{username:owner.username,xp:0});
 assert.equal(await findPeer(peer),undefined);
 await writeFile(file,JSON.stringify({owner,peer}),{mode:0o600,flag:'wx'});
 console.log('Seeded only synthetic recruiter; peer credentials are not an account.');
}else{
 const state=JSON.parse(await readFile(file,'utf8')), {owner,peer}=state;
 const a=await login(owner);
 const fields='id,referrer_id,referred_id,code,claimed';
 const peerUser=await findPeer(peer);
 if(['before','created'].includes(stage))assert.equal(peerUser,undefined,'Peer existed before native signup');
 if(stage==='confirm'){
   assert(peerUser&&!peerUser.email_confirmed_at,'Expected genuinely unconfirmed native signup');
   const profile=ok(await admin.from('profiles').select('id,username,xp,level').eq('id',peerUser.id).single());
   assert.equal(profile.username,peer.username);assert.equal(profile.xp,0);
   const codes=ok(await a.from('referrals').select(fields));assert.equal(codes.length,1);assert.equal(codes[0].claimed,false);assert.equal(codes[0].referred_id,null);
   const ledger=ok(await admin.from('xp_reward_ledger').select('reward_key').in('user_id',[owner.id,peerUser.id]));assert.equal(ledger.length,0);
   const xpA=ok(await a.from('profiles').select('xp').eq('id',owner.id).single());assert.equal(xpA.xp,0);
   const unauth=createClient(api.origin,process.env.ANON_KEY,opts);
   const pre=await unauth.auth.signInWithPassword({email:peer.email,password:peer.password});assert(pre.error&&!pre.data.session,'Unconfirmed account could sign in');
   await writeFile(join(evidence,'before-confirm.json'),JSON.stringify({codes,profile,ledger,xpA,unconfirmed:true},null,2));
   await confirmMail(peer);
   const confirmed=await findPeer(peer);assert(confirmed?.email_confirmed_at&&confirmed.id===peerUser.id,'Signup not confirmed');
   console.log('PASS real unconfirmed peer; trigger-created profile; no premature claim or XP');
 }else{
   if(peerUser)peer.id=peerUser.id;
   const b=peerUser?.email_confirmed_at?await login(peer):null;
   async function snapshot(){
     const codes=ok(await a.from('referrals').select(fields));
     const peerCodes=b?ok(await b.from('referrals').select(fields)):[];
     const stats=ok(await a.rpc('get_referral_stats',{p_user_id:owner.id}));
     const xpA=ok(await a.from('profiles').select('xp,level').eq('id',owner.id).single());
     const xpB=b?ok(await b.from('profiles').select('xp,level').eq('id',peer.id).single()):null;
     const ledgerA=ok(await a.from('xp_reward_ledger').select('reward_key,source,xp_amount,applied_at'));
     const ledgerB=b?ok(await b.from('xp_reward_ledger').select('reward_key,source,xp_amount,applied_at')):[];
     return {codes,peerCodes,stats,xpA,xpB,ledgerA,ledgerB};
   }
   let result=await snapshot();
   const claimed=['signup','relaunch','peer-home'].includes(stage);
   if(stage==='signup')for(let i=0;i<20&&!result.codes[0]?.claimed;i++){await sleep(500);result=await snapshot();}
   await writeFile(join(evidence,stage+'.json'),JSON.stringify({stage,...result},null,2));
   const {codes,peerCodes,stats,xpA,xpB,ledgerA,ledgerB}=result;
   if(stage!=='diagnostic'){
     if(stage==='before')assert.deepEqual(codes,[]);
     else {assert.equal(codes.length,1);assert.equal(codes[0].code,'NATIVEQA55');assert.equal(codes[0].referrer_id,owner.id);assert.equal(codes[0].claimed,claimed);assert.equal(codes[0].referred_id,claimed?peer.id:null);}
     assert.deepEqual(peerCodes,claimed?codes:[]);
     assert.deepEqual(stats,{total:stage==='before'?0:1,claimed:claimed?1:0});
     assert.equal(xpA.xp,claimed?500:0);assert.equal(xpB?.xp,claimed?250:undefined);
     assert.equal(ledgerA.length,claimed?1:0);assert.equal(ledgerB.length,claimed?1:0);
     if(claimed){
       assert.equal(ledgerA[0].reward_key,'referral:'+codes[0].id+':recruiter');assert.equal(ledgerA[0].xp_amount,500);
       assert.equal(ledgerB[0].reward_key,'referral:'+codes[0].id+':new_user');assert.equal(ledgerB[0].xp_amount,250);
       assert.ok(ledgerA[0].applied_at&&ledgerB[0].applied_at);
     }
   }
   console.log('PASS read-only Auth referral readback '+stage+' code count '+codes.length);
 }
}
