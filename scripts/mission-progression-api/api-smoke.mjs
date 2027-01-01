// Real disposable Supabase Auth + REST + Storage only; never remote credentials.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const origin=new URL(process.env.API_URL??'');assert(['127.0.0.1','localhost','[::1]'].includes(origin.hostname));
const req=createRequire(join(process.env.CHECKOUT,'package.json'));const {createClient}=req('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(origin.origin,process.env.SERVICE_ROLE_KEY,opts);
const anon=()=>createClient(origin.origin,process.env.ANON_KEY,opts);
const must=(label,result)=>{assert.equal(result.error,null,`${label}: ${result.error?.message}`);return result.data;};
const fails=(label,result)=>assert(result.error,`${label} must fail`);
const tag=randomUUID();const password='Synthetic-'+randomUUID()+'!9';
async function actor(n){const email=`sq-progression-${n}-${tag}@example.invalid`;const {user}=must('new synthetic Auth account',await admin.auth.admin.createUser({email,password,email_confirm:true}));must('profile-only identity',await admin.from('profiles').insert({id:user.id,skill_level:'beginner'}));return{id:user.id,email};}
async function login(actor){const c=anon();assert.equal(must('real password sign-in',await c.auth.signInWithPassword({email:actor.email,password})).user.id,actor.id);return c;}
const [one,two]=await Promise.all([actor('one'),actor('two')]);const c=await login(one),other=await login(two);
assert.equal(must('legacy users empty',await admin.from('users').select('id')).length,0);
const rpc=(client,name,args)=>client.rpc(name,args);const board=()=>rpc(c,'get_mission_progression');
fails('anon board denied',await rpc(anon(),'get_mission_progression'));
const first=must('board authenticated',await board());assert.equal(first.daily.length,4);assert.equal(first.weekly.length,3);assert.equal(first.bonus.length,0);
const concurrent=await Promise.all([board(),board(),board()]);for(const response of concurrent)assert.deepEqual(must('concurrent same board',response),first);
assert.equal(must('no evidence claim',await rpc(c,'claim_progression_mission',{p_mission_id:first.daily[0].id})).success,false);
assert.equal(must('foreign mission claim denied',await rpc(other,'claim_progression_mission',{p_mission_id:first.daily[0].id})).success,false);
fails('client cannot fabricate session',await c.from('skate_activity_sessions').insert({user_id:one.id,status:'completed',active_seconds:99999}));
const spots=Array.from({length:3},()=>randomUUID());must('synthetic parks',await admin.from('skate_spots').insert(spots.map((id,i)=>({id,name:`Synthetic Park ${i}`,latitude:0,longitude:i,spot_type:'PARK',status:'active',bust_risk:'LOW'}))));
const day=new Date().toISOString().slice(0,10);const ended=new Date(Date.now()-1000).toISOString();
must('synthetic server-completed session fixtures',await admin.from('skate_activity_sessions').insert(spots.map(spot_id=>({user_id:one.id,spot_id,started_at:day+'T00:00:00Z',ended_at:ended,active_seconds:3600,status:'completed',trick_count:2}))));
const ready=must('activity progress',await board()).daily.filter(d=>d.progress===d.target);assert.equal(ready.length,3);
const awards=await Promise.all([rpc(c,'claim_progression_mission',{p_mission_id:ready[0].id}),rpc(c,'claim_progression_mission',{p_mission_id:ready[0].id})]);assert.equal(awards.map(x=>must('concurrent claim',x).xp_awarded).reduce((a,b)=>a+b,0),ready[0].reward);
for(const m of ready.slice(1))assert.equal(must('claim verified activity',await rpc(c,'claim_progression_mission',{p_mission_id:m.id})).xp_awarded,m.reward);
const bonus=must('bonus unlocked',await board());assert.equal(bonus.bonus.length,2);assert(bonus.bonus.every(x=>x.progress===0));assert.equal(bonus.streak,1);
const relog=await login(one);assert.deepEqual(must('fresh login board',await rpc(relog,'get_mission_progression')),bonus);
const hunts=must('list virtual hunt',await rpc(c,'list_virtual_spot_hunts'));assert.equal(hunts.length,1);assert.equal(hunts[0].park_name,null);const hunt=hunts[0];const coords={p_latitude:45.6031142,p_longitude:-122.7604865,p_accuracy:10};
fails('far location denied',await rpc(c,'request_virtual_hunt_marker',{p_hunt_id:hunt.id,...coords,p_latitude:40}));
const marker=must('near marker',await rpc(c,'request_virtual_hunt_marker',{p_hunt_id:hunt.id,...coords}));
fails('other account cannot redeem',await rpc(other,'redeem_virtual_hunt_marker',{p_token:marker.token,...coords,p_difficulty:'advanced'}));
const redeem=()=>rpc(c,'redeem_virtual_hunt_marker',{p_token:marker.token,...coords,p_difficulty:'advanced'});
const both=await Promise.all([redeem(),redeem()]);const challenge=must('first redeem',both[0]).challenge_id;assert.equal(must('duplicate redeem',both[1]).challenge_id,challenge);
assert.equal(must('other cannot read unsubmitted personal challenge',await other.from('challenges').select('id').eq('id',challenge)).length,0);
assert.equal(must('own challenge persisted',await c.from('challenges').select('id,trick').eq('id',challenge).single()).trick,'Ollie + Manual line');
const bytes=await readFile(process.env.FIXTURE_VIDEO);const binary=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);const path=`user_videos/${one.id}/${randomUUID()}.mp4`;
must('owned real Storage upload',await c.storage.from('skatetv-clips').upload(path,binary,{contentType:'video/mp4'}));
assert.deepEqual(Buffer.from(await must('real storage bytes download',await c.storage.from('skatetv-clips').download(path)).arrayBuffer()),bytes);
const url=c.storage.from('skatetv-clips').getPublicUrl(path).data.publicUrl;const media=must('own video row',await c.from('media').insert({user_id:one.id,type:'video',url,file_size:bytes.length,trick_name:'Ollie + Manual line'}).select('id').single());
fails('other cannot submit owned challenge',await rpc(other,'submit_challenge_proof',{p_challenge_id:challenge,p_media_id:media.id}));
const proof=must('proof submitted',await rpc(c,'submit_challenge_proof',{p_challenge_id:challenge,p_media_id:media.id}));assert.equal(proof.status,'PENDING');
assert.equal(must('no early stamp completion',await rpc(c,'list_virtual_spot_hunts'))[0].completed,false);
const criteria=must('community can now read judging criteria',await other.from('challenges').select('id,description').eq('id',challenge).single());assert.match(criteria.description,/Required location: Pier Park Skate Park/);
const judges=[two];for(let j=0;j<9;j++)judges.push(await actor(`judge${j}`));let last;
for(const judge of judges){const client=await login(judge);last=must('real judge vote',await rpc(client,'judge_challenge_submission',{p_submission_id:proof.submission_id,p_vote:'STOMPED'}));}
assert.equal(last.status,'APPROVED');assert.equal(last.challenge_reward,125);
const recap=must('recap own Auth identity',await rpc(relog,'get_skate_passport_recap',{p_year:Number(day.slice(0,4))}));assert.equal(recap.hunt_stamps,1);assert.equal(recap.hunt_proofs,1);assert.equal(recap.sessions,3);assert.equal(recap.active_minutes,180);assert.equal(recap.mapped_spots,3);assert.equal(recap.verified_proofs,1);assert.equal(recap.distinct_tricks,2);
const otherRecap=must('other recap isolated',await rpc(other,'get_skate_passport_recap',{p_year:Number(day.slice(0,4))}));assert.equal(otherRecap.hunt_stamps,0);assert.equal(otherRecap.sessions,0);
// The real RPC must count UTC Monday through now, including the prior
// calendar year when the current UTC week straddles New Year.
const currentYear=Number(day.slice(0,4));
const now=new Date();const monday=new Date(now);monday.setUTCHours(0,0,0,0);monday.setUTCDate(monday.getUTCDate()-((monday.getUTCDay()+6)%7));
const row=(ends,seconds,tricks,status='completed',spot=null)=>({user_id:two.id,spot_id:spot,started_at:new Date(ends.getTime()-Math.max(seconds,60)*1000).toISOString(),ended_at:ends.toISOString(),active_seconds:seconds,trick_count:tricks,status});
must('weekly recap synthetic boundaries',await admin.from('skate_activity_sessions').insert([
 row(monday,125,3,'completed',spots[0]),row(new Date(now.getTime()-1000),65,2),
 row(new Date(monday.getTime()-1000),999,99),
 row(new Date(now.getTime()+3600000),999,99),
 row(new Date(now.getTime()-1000),999,99,'active'),
 row(new Date(now.getTime()-1000),0,99),
]));
const weekly=must('fresh authenticated weekly recap',await rpc(await login(two),'get_skate_passport_recap',{p_year:currentYear}));
assert.deepEqual(weekly.week,{sessions:2,active_minutes:3,trick_logs:5,mapped_spots:1});
assert.deepEqual(must('weekly recap owner isolation',await rpc(relog,'get_skate_passport_recap',{p_year:currentYear})).week,recap.week);
assert.equal(must('historical year excludes current week',await rpc(other,'get_skate_passport_recap',{p_year:currentYear-1})).week,null);
fails('anonymous private recap denied',await rpc(anon(),'get_skate_passport_recap',{p_year:currentYear}));
console.log('PASS: actual Auth/REST private weekly recap, UTC Monday boundary, prior-year week carryover when applicable, future/active/zero excluded, owner isolation.');
const cards=must('rotating skill cards',await rpc(relog,'list_rotating_proof_challenges'));assert.equal(cards.length,3);const slot=cards[0].id;
const started=must('start actual skill challenge',await rpc(relog,'start_rotating_proof_challenge',{p_slot_id:slot}));assert.equal(must('repeat slot stable',await rpc(relog,'start_rotating_proof_challenge',{p_slot_id:slot})).challenge_id,started.challenge_id);fails('other cannot start owner slot',await rpc(other,'start_rotating_proof_challenge',{p_slot_id:slot}));
console.log('PASS: actual disposable Auth/REST/Storage; mission concurrency, bonus unlock, map marker owner and replay, targeted real video byte upload and 10-judge XP approval, recap and fresh-login persistence, rotating skill challenge. Synthetic activity only.');
