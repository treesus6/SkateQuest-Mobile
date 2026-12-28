// Real Auth, PostgREST and Realtime on a guarded disposable stack; no UI or live project.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const api=new URL(process.env.API_URL),db=new URL(process.env.DB_URL);
assert(api.origin==='http://127.0.0.1:54321'&&api.pathname==='/');
assert(db.hostname==='127.0.0.1'&&db.port==='54322'&&['postgres:','postgresql:'].includes(db.protocol));
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const fresh=()=>createClient(api.origin,process.env.ANON_KEY,opts);
const must=(label,r)=>{assert.equal(r.error,null,label+': '+(r.error?.code||'')+' '+(r.error?.message||''));return r.data;};
const deny=(label,r,match)=>{assert(r.error,label+' unexpectedly succeeded');assert.match(r.error.message,match);};
async function login(u){const c=fresh();let s=must('real sign in',await c.auth.signInWithPassword({email:u.email,password:u.password}));assert.equal(s.user.id,u.id);await c.realtime.setAuth(s.session.access_token);return c;}
async function makeUser(){let email=randomUUID()+'@example.invalid',password='SqQa!'+randomUUID();let u=must('create synthetic Auth',await admin.auth.admin.createUser({email,password,email_confirm:true})).user;must('seed profile',await admin.from('profiles').insert({id:u.id}));assert.equal(must('check legacy identity absent',await admin.from('users').select('id').eq('id',u.id)).length,0);let who={id:u.id,email,password};return {...who,c:await login(who)};}
const a=await makeUser(),b=await makeUser(),c=await makeUser(),ca=randomUUID(),cb=randomUUID(),seed=randomUUID();
must('seed synthetic crews',await admin.from('crews').insert([{id:ca,name:'QA A'},{id:cb,name:'QA B'}]));
must('seed synthetic memberships',await admin.from('crew_members').insert([{crew_id:ca,user_id:a.id},{crew_id:cb,user_id:b.id}]));
const create=(client)=>client.rpc('create_crew_battle',{p_crew_a_id:ca,p_crew_b_id:cb,p_trick_name:'Kickflip',p_duration_hours:24,p_spot_id:null});
const vote=(client,id,side)=>client.rpc('vote_crew_battle',{p_battle_id:id,p_side:side});
let red=await create(a.c);assert.equal(red.error?.code,'23503');assert.match(red.error.message,/crew_battles_created_by_fkey/);
must('seed baseline battle',await admin.from('crew_battles').insert({id:seed,crew_a_id:ca,crew_b_id:cb,trick_name:'QA red',ends_at:new Date(Date.now()+3600000).toISOString()}));
red=await vote(b.c,seed,'b');assert.equal(red.error?.code,'23503');assert.match(red.error.message,/crew_battle_votes_user_id_fkey/);
console.log('EXPECTED RED: real Auth/PostgREST create and vote fail 23503 on both legacy identity foreign keys.');
must('remove baseline synthetic battle',await admin.from('crew_battles').delete().eq('id',seed));
execFileSync('psql',[process.env.DB_URL,'-X','--set=ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./crew-battle-identity-proposal.sql',import.meta.url))],{stdio:'inherit'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const streams=[];
// Existing diagnostic established that SUBSCRIBED precedes postgres_changes ok.
// Await both signals before any test event, with bounded failure (never bypass).
async function subscribe(client,label){
 const events=[]; const system=[];
 const ch=client.channel('crew-battles-live-'+label)
  .on('postgres_changes',{event:'*',schema:'public',table:'crew_battles'},p=>events.push(p))
  .on('postgres_changes',{event:'*',schema:'public',table:'crew_battle_votes'},p=>events.push(p))
  .on('system',{},p=>{system.push({extension:p.extension,status:p.status});console.log('Realtime system signal',label,p.extension,p.status);});
 streams.push({client,ch,events,system,label});
 await new Promise((resolve,reject)=>{let timer=setTimeout(()=>reject(Error('Realtime subscription timeout '+label)),45000);ch.subscribe((s,e)=>{if(s==='SUBSCRIBED'){clearTimeout(timer);resolve();}else if(s==='CHANNEL_ERROR'||s==='TIMED_OUT'){clearTimeout(timer);reject(Error('Realtime subscription '+label+' '+s+' '+(e?.message||'')));}});});
 const deadline=Date.now()+45000;
 while(!system.some(p=>p.extension==='postgres_changes'&&p.status==='ok')){
  if(Date.now()>=deadline)throw Error('Realtime replication readiness timeout '+label);
  await sleep(100);
 }
 console.log('Realtime channel and postgres_changes ready',label);
 return events;
}
async function waitEvent(events,predicate,label){const end=Date.now()+45000;while(Date.now()<end){if(events.some(predicate))return;await sleep(200);}console.log('Realtime diagnostic',JSON.stringify(streams.map(s=>({label:s.label,system:s.system,events:s.events.map(e=>({table:e.table,eventType:e.eventType}))}))));
 const publication=execFileSync('psql',[process.env.DB_URL,'-X','-At','--set=ON_ERROR_STOP=1','-c',"select tablename from pg_publication_tables where pubname='supabase_realtime' order by tablename; select plugin,active from pg_replication_slots;"],{encoding:'utf8'});console.log('Local publication / replication slots:',publication);throw Error('Missing real Realtime event: '+label);}
const getAll=client=>client.from('crew_battles').select('*,crew_a:crews!crew_battles_crew_a_id_fkey(id,name,total_xp),crew_b:crews!crew_battles_crew_b_id_fkey(id,name,total_xp),winner_crew:crews!crew_battles_winner_crew_id_fkey(id,name,total_xp)').order('created_at',{ascending:false});
const ownVotes=(client,id)=>client.from('crew_battle_votes').select('battle_id,crew_voted').eq('user_id',id);
try {
 // Control is a separate, already visible synthetic row. It cannot satisfy the actual RPC event assertions.
 const control=randomUUID();
 must('seed known-visible control row',await admin.from('crew_battles').insert({id:control,crew_a_id:ca,crew_b_id:cb,trick_name:'QA control before',ends_at:new Date(Date.now()+3600000).toISOString(),status:'completed'}));
 const [ae,be]=await Promise.all([subscribe(a.c,'a'),subscribe(b.c,'b')]);
 for(const [label,client] of [['A',a.c],['B',b.c]]){
  const visible=must(label+' exact control REST read',await client.from('crew_battles').select('id,trick_name').eq('id',control).single());
  assert.deepEqual(visible,{id:control,trick_name:'QA control before'});
 }
 must('emit post-ready control update',await admin.from('crew_battles').update({trick_name:'QA control after'}).eq('id',control).select('id').single());
 const controlEvent=p=>p.table==='crew_battles'&&p.eventType==='UPDATE'&&p.new.id===control&&p.new.trick_name==='QA control after';
 await Promise.all([waitEvent(ae,controlEvent,'A receives known-visible post-ready control'),waitEvent(be,controlEvent,'B receives known-visible post-ready control')]);
 console.log('PASS: both authenticated clients REST-read exact control and receive its post-readiness Realtime update.');
 must('remove control fixture',await admin.from('crew_battles').delete().eq('id',control));
 const battle=must('create battle',await create(a.c));assert(battle);
 // Read-back API independently before waiting for websocket delivery.
 let created=must('created battle readback before realtime',await getAll(b.c))[0];assert.equal(created.id,battle);assert.equal(created.created_by,a.id);console.log('PASS: repaired create confirmed by independent authenticated REST read.');
 await waitEvent(be,p=>p.table==='crew_battles'&&p.eventType==='INSERT'&&p.new.id===battle,'B sees A create');
 let [row]=must('other account embedded read',await getAll(b.c));assert.equal(row.created_by,a.id);assert.equal(row.crew_a.name,'QA A');assert.equal(row.crew_b.name,'QA B');
 deny('duplicate battle',await create(a.c),/already have an active battle/);
 deny('nonmember create',await create(c.c),/must be a member/);
 assert.equal(must('B votes',await vote(b.c,battle,'a')).votes_a,1);
 await waitEvent(ae,p=>p.table==='crew_battle_votes'&&p.eventType==='INSERT'&&p.new.battle_id===battle&&p.new.user_id===b.id,'A sees B vote row');
 await waitEvent(ae,p=>p.table==='crew_battles'&&p.eventType==='UPDATE'&&p.new.id===battle&&p.new.votes_a===1,'A sees B tally');
 assert.equal(must('A votes',await vote(a.c,battle,'b')).votes_b,1);
 await waitEvent(be,p=>p.table==='crew_battle_votes'&&p.eventType==='INSERT'&&p.new.battle_id===battle&&p.new.user_id===a.id,'B sees A vote row');
 await waitEvent(be,p=>p.table==='crew_battles'&&p.eventType==='UPDATE'&&p.new.id===battle&&p.new.votes_b===1,'B sees A tally');
 assert.equal(must('public spectator vote',await vote(c.c,battle,'a')).votes_a,2);
 deny('duplicate vote',await vote(b.c,battle,'b'),/already voted/);
 assert((await a.c.from('crew_battles').update({votes_a:100}).eq('id',battle)).error);
 assert((await vote(fresh(),battle,'a')).error);
 assert.equal(must('public read',await getAll(fresh())).length,1);
 const again=await login(a);assert.deepEqual(must('own vote after fresh login',await ownVotes(again,a.id)),[{battle_id:battle,crew_voted:'b'}]);
 row=must('fresh tally',await getAll(again))[0];assert.equal(row.votes_a,2);assert.equal(row.votes_b,1);
 console.log('PASS: real two-account Realtime create and both vote directions, embedded readback, fresh login, member/duplicate/direct-write/anonymous guards.');
 must('expire synthetic battle',await admin.from('crew_battles').update({ends_at:new Date(Date.now()-1000).toISOString()}).eq('id',battle));
 const finalize=()=>execFileSync('psql',[process.env.DB_URL,'-X','-At','--set=ON_ERROR_STOP=1','-c','select private.finalize_crew_battles()'],{encoding:'utf8'}).trim();
 assert.equal(finalize(),'1');assert.equal(finalize(),'0');
 row=must('final readback',await getAll(b.c))[0];assert.equal(row.status,'completed');assert.equal(row.winner_crew_id,ca);assert.equal(row.winner_crew.total_xp,500);
 must('delete synthetic Auth user',await admin.auth.admin.deleteUser(a.id));
 row=must('creator FK readback',await getAll(b.c))[0];assert.equal(row.created_by,null);
 assert.equal(must('vote cascade readback',await b.c.from('crew_battle_votes').select('id').eq('battle_id',battle)).length,2);
 console.log('PASS: once-only 500 crew XP and original FK deletion semantics on disposable local backend.');
} finally {await Promise.all(streams.map(({client,ch})=>client.removeChannel(ch)));}
