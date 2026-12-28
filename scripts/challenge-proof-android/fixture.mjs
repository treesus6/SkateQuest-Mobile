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
 const skater=await account('sq_native_skater'),peer=await account('sq_native_peer');
 await writeFile(file,JSON.stringify({skater,peer}),{mode:0o600,flag:'wx'});
 console.log('Seeded two synthetic public profiles only. No skating status or rewards.');
}else{
 const state=JSON.parse(await readFile(file,'utf8'));
 const [a,b]=await Promise.all([login(state.skater),login(state.peer)]);
 const fields='user_id,started_at,expires_at,profiles(username,avatar_url)';
 const own=ok(await a.from('skating_now').select(fields));
 const peer=ok(await b.from('skating_now').select(fields));
 const spot=ok(await a.from('live_checkins').select('id'));
 const peerSpot=ok(await b.from('live_checkins').select('id'));
 const rewards=ok(await a.from('xp_reward_ledger').select('id'));
 const profile=ok(await a.from('profiles').select('xp,parks_visited').eq('id',state.skater.id).single());
 if(stage!=='diagnostic'){
   assert.deepEqual(spot,[]);assert.deepEqual(peerSpot,[]);assert.deepEqual(rewards,[]);
   assert.deepEqual(profile,{xp:0,parks_visited:0});
   assert.deepEqual(own,peer);
   if(['started','relaunch','peer-visible'].includes(stage)){
     assert.equal(own.length,1);assert.equal(own[0].user_id,state.skater.id);
     assert.equal(own[0].profiles.username,state.skater.username);
     assert.equal(Date.parse(own[0].expires_at)-Date.parse(own[0].started_at),3600000);
     assert.ok(Date.parse(own[0].expires_at)>Date.now());
   }else if(['before','stopped','peer-cleared'].includes(stage)) assert.deepEqual(own,[]);
   else throw Error('Unknown stage');
 }
 await writeFile(join(evidence,stage+'.json'),JSON.stringify({stage,own,peer,spot,peerSpot,rewards,profile},null,2));
 console.log('PASS separate real Auth readback '+stage+' row count '+own.length);
}
