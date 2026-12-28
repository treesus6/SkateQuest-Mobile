// Real isolated Auth/PostgREST peer; no hosted accounts, no fake events.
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
async function make(name,crewName){
 const suffix=randomUUID().replaceAll('-','').slice(0,12),email='sq'+suffix+'@example.com',password='SqProofQA42'+suffix;
 const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{username:name}}));
 const profile=ok(await admin.from('profiles').select('username').eq('id',user.id).single());assert.equal(profile.username,name);
 assert.equal(ok(await admin.from('users').select('id').eq('id',user.id)).length,0,'Legacy identity must not exist');
 const crewId=randomUUID();
 ok(await admin.from('crews').insert({id:crewId,name:crewName,created_by:user.id,member_count:1,total_xp:0}));
 ok(await admin.from('crew_members').insert({crew_id:crewId,user_id:user.id}));
 return {id:user.id,email,password,username:name,crewId,crewName};
}
async function login(a){
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 const session=ok(await c.auth.signInWithPassword({email:a.email,password:a.password}));assert.equal(session.user.id,a.id);
 await c.realtime.setAuth(session.session.access_token);
 return c;
}
if(stage==='seed'){
 const owner=await make('sq_battle_owner','QA North'),peer=await make('sq_battle_peer','QA South');
 await writeFile(file,JSON.stringify({owner,peer}),{mode:0o600,flag:'wx'});
 console.log('Seeded profile-only Auth participants and their crews; no battles or votes.');
}else{
 const {owner,peer}=JSON.parse(await readFile(file,'utf8'));
 const [a,b]=await Promise.all([login(owner),login(peer)]);
 const getAll=c=>c.from('crew_battles').select('*,crew_a:crews!crew_battles_crew_a_id_fkey(id,name,total_xp),crew_b:crews!crew_battles_crew_b_id_fkey(id,name,total_xp),winner_crew:crews!crew_battles_winner_crew_id_fkey(id,name,total_xp)').order('created_at',{ascending:false});
 const both=async()=>{const aa=ok(await getAll(a)),bb=ok(await getAll(b));assert.deepEqual(aa,bb);return aa;};
 const ownVotes=(c,u)=>c.from('crew_battle_votes').select('battle_id,crew_voted').eq('user_id',u.id);
 let battles=await both();
 if(stage==='observe'){
   assert.equal(battles.length,1); const id=battles[0].id;
   const events=[],system=[];
   const ch=b.channel('qa-peer-observer')
     .on('postgres_changes',{event:'*',schema:'public',table:'crew_battles'},p=>events.push(p))
     .on('postgres_changes',{event:'*',schema:'public',table:'crew_battle_votes'},p=>events.push(p))
     .on('system',{},p=>system.push({extension:p.extension,status:p.status}));
   try{
     await new Promise((resolve,reject)=>{let t=setTimeout(()=>reject(Error('peer subscribe timeout')),30000);ch.subscribe(s=>{if(s==='SUBSCRIBED'){clearTimeout(t);resolve();}else if(s==='CHANNEL_ERROR'||s==='TIMED_OUT'){clearTimeout(t);reject(Error('peer subscribe '+s));}});});
     for(let i=0;i<150&&!system.some(x=>x.extension==='postgres_changes'&&x.status==='ok');i++)await sleep(200);
     assert(system.some(x=>x.extension==='postgres_changes'&&x.status==='ok'),'Peer replication not ready');
     await writeFile(join(evidence,'peer-observer-ready.json'),JSON.stringify({id,system}),{flag:'wx'});
     const validVote=()=>events.some(e=>e.table==='crew_battle_votes'&&e.eventType==='INSERT'&&e.new.battle_id===id&&e.new.crew_voted==='a'&&e.new.user_id===owner.id);
     const validTally=()=>events.some(e=>e.table==='crew_battles'&&e.eventType==='UPDATE'&&e.new.id===id&&e.new.votes_a===1&&e.new.votes_b===1);
     for(let i=0;i<300&&!(validVote()&&validTally());i++)await sleep(200);
     assert(validVote()&&validTally(),'Missing Android-originated Realtime vote/tally at peer');
     await writeFile(join(evidence,'peer-observed.json'),JSON.stringify({id,system,vote:validVote(),tally:validTally()}));
     console.log('PASS peer received actual Android vote and tally via Realtime');
   }finally{await b.removeChannel(ch);}
 }else{
   if(stage==='before')assert.deepEqual(battles,[]);
   if(stage==='peer-vote'){
     assert.equal(battles.length,1);assert.equal(battles[0].votes_b,0);
     const data=ok(await b.rpc('vote_crew_battle',{p_battle_id:battles[0].id,p_side:'b'}));assert.equal(data.success,true);
     battles=await both();
   }
   const ownerVotes=ok(await ownVotes(a,owner)),peerVotes=ok(await ownVotes(b,peer));
   await writeFile(join(evidence,stage+'.json'),JSON.stringify({battles,ownerVotes,peerVotes},null,2));
   if(stage!=='diagnostic'&&stage!=='before'){
     assert.equal(battles.length,1);const row=battles[0];
     assert.equal(row.crew_a_id,owner.crewId);assert.equal(row.crew_b_id,peer.crewId);assert.equal(row.created_by,owner.id);assert.equal(row.trick_name,'Kickflip');
     assert.equal(row.crew_a.name,owner.crewName);assert.equal(row.crew_b.name,peer.crewName);
     assert.equal(row.status,'active');assert.equal(row.reward_xp,500);assert.equal(row.crew_a.total_xp,0);assert.equal(row.crew_b.total_xp,0);
     const votedA=['android-vote','relaunch','peer-home'].includes(stage),votedB=stage!=='created';
     assert.equal(row.votes_a,votedA?1:0);assert.equal(row.votes_b,votedB?1:0);
     assert.deepEqual(ownerVotes,votedA?[{battle_id:row.id,crew_voted:'a'}]:[]);
     assert.deepEqual(peerVotes,votedB?[{battle_id:row.id,crew_voted:'b'}]:[]);
   }
   console.log('PASS separate authenticated crew battle readback '+stage);
 }
}
