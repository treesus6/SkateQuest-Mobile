// Synthetic disposable local Auth and readback, not hosted or mocked.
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
const eventName='QA Winter Season';
async function make(name){
 const suffix=randomUUID().replaceAll('-','').slice(0,12),email='sq'+suffix+'@example.com',password='SqProofQA42'+suffix;
 const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{username:name}}));
 const profile=ok(await admin.from('profiles').select('username,xp,level').eq('id',user.id).single());
 assert.deepEqual(profile,{username:name,xp:0,level:1});
 return {id:user.id,email,password,username:name};
}
async function login(a){
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 const session=ok(await c.auth.signInWithPassword({email:a.email,password:a.password}));assert.equal(session.user.id,a.id);
 return c;
}
if(stage==='seed'){
 const owner=await make('sq_season_owner'),peer=await make('sq_season_peer');
 const now=Date.now();
 ok(await admin.from('seasonal_events').insert({name:eventName,description:'Synthetic QA only',start_date:new Date(now-3600000).toISOString(),end_date:new Date(now+3*86400000).toISOString(),rewards:{xp_multiplier:24}}));
 await writeFile(file,JSON.stringify({owner,peer}),{mode:0o600,flag:'wx'});
 console.log('Seeded 600-XP day-one synthetic season and two real local Auth accounts; no claims.');
}else{
 const {owner,peer}=JSON.parse(await readFile(file,'utf8'));
 const [a,b]=await Promise.all([login(owner),login(peer)]);
 const event=ok(await a.from('seasonal_events').select('id,name,start_date,end_date,rewards').eq('name',eventName).single());
 assert.equal(event.rewards.xp_multiplier,24);
 assert.equal(Math.floor((Date.now()-Date.parse(event.start_date))/86400000),0);
 if(stage==='duplicate'){
  const duplicate=ok(await a.rpc('claim_seasonal_reward',{p_event_id:event.id}));
  assert.equal(duplicate.claimed,false);assert.equal(duplicate.day_number,1);
 }
 const claimQuery=(c,id)=>c.from('seasonal_reward_claims').select('id,event_id,claim_date,day_number,xp_awarded').eq('event_id',event.id).eq('user_id',id);
 const ledgerQuery=(c,id)=>c.from('xp_reward_ledger').select('reward_key,source,xp_amount,applied_at').eq('user_id',id).order('reward_key');
 const profileQuery=(c,id)=>c.from('profiles').select('id,xp,level').eq('id',id).single();
 const [claims,peerClaims,crossClaims,ledger,peerLedger,crossLedger,ownerProfile,peerProfile]=await Promise.all([
  claimQuery(a,owner.id),claimQuery(b,peer.id),claimQuery(b,owner.id),ledgerQuery(a,owner.id),ledgerQuery(b,peer.id),ledgerQuery(b,owner.id),profileQuery(a,owner.id),profileQuery(b,peer.id)
 ]).then(rs=>rs.map(ok));
 await writeFile(join(evidence,stage+'.json'),JSON.stringify({event,claims,peerClaims,crossClaims,ledger,peerLedger,crossLedger,ownerProfile,peerProfile},null,2));
 if(stage!=='diagnostic'){
  assert.deepEqual(peerClaims,[]);assert.deepEqual(crossClaims,[]);assert.deepEqual(peerLedger,[]);assert.deepEqual(crossLedger,[]);
  assert.equal(peerProfile.xp,0);assert.equal(peerProfile.level,1);
  if(stage==='before'){
   assert.deepEqual(claims,[]);assert.deepEqual(ledger,[]);assert.equal(ownerProfile.xp,0);assert.equal(ownerProfile.level,1);
  }else{
   assert.equal(claims.length,1);const claim=claims[0];
   assert.equal(claim.day_number,1);assert.equal(claim.xp_awarded,600);assert.equal(claim.claim_date,new Date().toISOString().slice(0,10));
   assert.equal(ownerProfile.xp,600);assert.equal(ownerProfile.level,3);
   assert.deepEqual(ledger.map(l=>l.xp_amount),[500,100]);assert(ledger.every(l=>l.applied_at&&l.source==='seasonal_reward'));
   assert.deepEqual(ledger.map(l=>l.reward_key),[1,2].map(i=>'seasonal:'+event.id+':'+claim.claim_date+':'+i));
  }
 }
 console.log('PASS separate authenticated seasonal readback '+stage);
}
