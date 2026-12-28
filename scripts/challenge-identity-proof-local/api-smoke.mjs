// Real local Supabase Auth + Storage + REST proof smoke. No production endpoints.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const loopback = (url) => {
  const u = new URL(url);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname), 'ONLY loopback Supabase permitted');
  assert(u.protocol === 'http:' || u.protocol === 'https:');
  assert(!u.username && !u.password && u.pathname === '/');
  return u.origin;
};
const api = loopback(process.env.API_URL ?? '');
assert(process.env.ANON_KEY && process.env.SERVICE_ROLE_KEY, 'Local keys required');
const require = createRequire(join(process.env.CHECKOUT ?? process.cwd(), 'package.json'));
const { createClient } = require('@supabase/supabase-js');
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(api, process.env.SERVICE_ROLE_KEY, opts);
const freshClient = () => createClient(api, process.env.ANON_KEY, opts);
const must = (label, res) => {
  assert.equal(res.error, null, label + ': ' + (res.error?.message ?? ''));
  return res.data;
};
const fails = (label, res, pattern) => {
  assert(res.error, label + ' must fail');
  if (pattern) assert.match(res.error.message, pattern, label);
};
const token = randomUUID().replaceAll('-', '');
const password = 'Fixture-' + randomUUID() + '!9';
const makeUser = async (label) => {
  const email = 'sq-proof-' + label + '-' + token + '@example.invalid';
  const data = must('admin create local synthetic account', await admin.auth.admin.createUser({
    email, password, email_confirm: true,
  }));
  const id = data.user.id;
  must('fixture profile (no legacy identity)', await admin.from('profiles').insert({ id }));
  return { id, email };
};
const signIn = async (user) => {
  const c = freshClient();
  const data = must('local sign-in', await c.auth.signInWithPassword({ email: user.email, password }));
  assert.equal(data.user.id, user.id);
  assert.equal(must('auth getUser', await c.auth.getUser()).user.id, user.id);
  return c;
};
const bytes = await readFile(process.env.FIXTURE_VIDEO ?? '');
assert(bytes.length > 32 && bytes.subarray(4, 8).toString() === 'ftyp', 'Expected generated MP4 file');
const binary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const [skater, other] = [await makeUser('skater'), await makeUser('other')];
const judges = [other];
for (let i=1; i<10; i++) judges.push(await makeUser('judge'+i));
assert.equal(must('legacy users stay empty',await admin.from('users').select('id')).length,0);
const s = await signIn(skater);
const o = await signIn(other);
const challenge = randomUUID(), bounty = randomUUID(), missionChallenge = randomUUID();
must('seed challenge rows', await admin.from('challenges').insert([
  { id: challenge, title: 'Synthetic public challenge', trick: 'Ollie', challenge_type: 'DAILY', xp_reward:50 },
  { id: missionChallenge, title: 'Synthetic upload mission', trick: 'Ollie', challenge_type: 'DAILY', requirement_type: 'upload_clip' },
]));
must('seed bounty', await admin.from('bounties').insert({
  id: bounty, created_by: other.id, trick_name: 'Ollie', description: 'Synthetic proof', status: 'open',
}));
const mission = randomUUID();
must('seed active upload mission', await admin.from('user_missions').insert({
  id: mission, user_id: skater.id, challenge_id: missionChallenge, progress_target: 100,
}));
const bucket = 'skatetv-clips';
const path = 'user_videos/' + skater.id + '/' + Date.now() + '.mp4';
const storage = (client) => client.storage.from(bucket);
fails('wrong owner cannot upload storage object', await storage(o).upload(path, binary, { contentType: 'video/mp4', upsert:false }));
must('signed-in upload', await storage(s).upload(path, binary, { contentType: 'video/mp4', upsert:false }));
const readback = must('signed-in actual storage object download', await storage(s).download(path));
assert.deepEqual(Buffer.from(await readback.arrayBuffer()), bytes);
const url = storage(s).getPublicUrl(path).data.publicUrl;
assert(url.startsWith(api));
const publicRead = await fetch(url);
assert.equal(publicRead.status, 200);
assert.deepEqual(Buffer.from(await publicRead.arrayBuffer()), bytes);
const payload = {
  user_id: skater.id, type: 'video', url, file_size: bytes.length, trick_name: 'Ollie',
};
fails('wrong owner cannot insert media row', await o.from('media').insert(payload));
const row = must('actual media row insert', await s.from('media').insert(payload).select().single());
assert(row.id);
assert.equal(row.url, url);
assert.equal(row.user_id, skater.id);
assert.equal(row.file_size, bytes.length);
const rpc = (client,name,args) => client.rpc(name,args);
fails('wrong owner bounty RPC', await rpc(o,'submit_bounty_claim',{p_bounty_id:bounty,p_media_id:row.id}), /owned media proof not found/i);
fails('wrong owner challenge RPC', await rpc(o,'submit_challenge_proof',{p_challenge_id:challenge,p_media_id:row.id}), /owned media proof not found/i);
// First exercise the original live-shaped FK with real API identity.
const red = await rpc(s,'submit_challenge_proof',{p_challenge_id:challenge,p_media_id:row.id});
assert.equal(red.error?.code,'23503');
assert.match(red.error.message,/challenge_submissions_user_auth_fkey/);
assert.equal(must('failed proof did not persist',await admin.from('challenge_submissions').select('id')).length,0);
console.log('EXPECTED RED: real Auth+Storage+PostgREST 23503 challenge_submissions_user_auth_fkey');
// Explicitly guard the disposable database before applying the review-only SQL.
const db = new URL(process.env.DB_URL ?? '');
assert(['127.0.0.1','localhost','[::1]'].includes(db.hostname));
assert(['postgres:','postgresql:'].includes(db.protocol));
execFileSync('psql',[db.href,'-X','--set=ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./challenge-identity-proposal.sql',import.meta.url))],{stdio:['ignore','pipe','pipe']});
console.log('Applied review-only FK proposal to the disposable local database, not production');
const b = must('bounty RPC', await rpc(s,'submit_bounty_claim',{p_bounty_id:bounty,p_media_id:row.id}));
const ch = must('challenge RPC', await rpc(s,'submit_challenge_proof',{p_challenge_id:challenge,p_media_id:row.id}));
assert(b.success && b.status === 'PENDING' && b.submission_id);
assert(ch.success && ch.status === 'PENDING' && ch.submission_id);
fails('duplicate bounty proof rejected', await rpc(s,'submit_bounty_claim',{p_bounty_id:bounty,p_media_id:row.id}), /already have a pending submission/i);
fails('duplicate challenge proof rejected', await rpc(s,'submit_challenge_proof',{p_challenge_id:challenge,p_media_id:row.id}), /already have a pending submission/i);

// New API client and a fresh login: checks persistent server data; does not
// claim actual Android app restart or a second physical device.
await s.auth.signOut();
const newSession = await signIn(skater);
const m2 = must('persisted media', await newSession.from('media').select('id,user_id,url,type,file_size').eq('id',row.id).single());
assert.equal(m2.url,url);
assert.equal(m2.user_id,skater.id);
assert.equal(m2.type,'video');
assert.equal(m2.file_size,bytes.length);
const br = must('persisted bounty proof', await newSession.from('bounty_submissions').select('*').eq('id',b.submission_id).single());
assert.equal(br.bounty_id,bounty); assert.equal(br.user_id,skater.id); assert.equal(br.media_id,row.id); assert.equal(br.video_url,url); assert.equal(br.status,'PENDING');
const cr = must('persisted challenge proof', await newSession.from('challenge_submissions').select('*').eq('id',ch.submission_id).single());
assert.equal(cr.challenge_id,challenge); assert.equal(cr.user_id,skater.id); assert.equal(cr.video_url,url); assert.equal(cr.status,'PENDING');
const comp = must('persisted completion is not falsely verified', await newSession.from('challenge_completions').select('*').eq('user_id',skater.id).eq('challenge_id',challenge).single());
assert.equal(comp.video_url,url); assert.equal(comp.completed,false); assert.equal(comp.verified,false);
const mm = must('actual media insert mission trigger', await newSession.from('user_missions').select('status,progress_current').eq('id',mission).single());
assert.equal(mm.status,'active'); assert.equal(mm.progress_current,1);
const events = must('mission progress event read-back', await newSession.from('mission_progress_events').select('event_key').eq('user_mission_id',mission));
assert.deepEqual(events.map(x=>x.event_key),['media:'+row.id]);
const rewards = must('no premature reward', await newSession.from('xp_reward_ledger').select('id').eq('user_id',skater.id));
assert.equal(rewards.length,0);
const again = must('storage readback after login', await storage(newSession).download(path));
assert.deepEqual(Buffer.from(await again.arrayBuffer()),bytes);
console.log('PASS: real local Supabase Auth/Storage, media+mission, challenge/bounty pending proof, no premature reward, wrong owner, duplicate denial, fresh login');
const judge = async (client,vote='STOMPED')=>rpc(client,'judge_challenge_submission',{p_submission_id:ch.submission_id,p_vote:vote});
fails('self vote',await judge(newSession),/cannot vote on your own/i);
for (const [i,u] of judges.entries()) {
  const client = await signIn(u);
  const j = must('real judge vote '+(i+1),await judge(client));
  assert.equal(j.judge_xp,10);
  assert.equal(j.stomped_votes,i+1);
  assert.equal(j.status,i===9?'APPROVED':'PENDING');
  assert.equal(j.challenge_reward,i===9?50:0);
  fails('repeat judge',await judge(client),/already voted|no longer pending/i);
  await client.auth.signOut();
}
await newSession.auth.signOut();
const finalSession = await signIn(skater);
const done = must('fresh-login approved proof',await finalSession.from('challenge_submissions').select('status,stomped_votes').eq('id',ch.submission_id).single());
assert.deepEqual(done,{status:'APPROVED',stomped_votes:10});
const completed = must('fresh-login verified completion',await finalSession.from('challenge_completions').select('completed,verified').eq('user_id',skater.id).eq('challenge_id',challenge).single());
assert.deepEqual(completed,{completed:true,verified:true});
const ownerXp=must('actual profile XP',await admin.from('profiles').select('xp').eq('id',skater.id).single());
assert.equal(ownerXp.xp,50);
const ledger=must('actual applied ledger',await admin.from('xp_reward_ledger').select('source,xp_amount,applied_at'));
assert.equal(ledger.length,11); assert(ledger.every(x=>x.applied_at)); assert.equal(ledger.reduce((s,x)=>s+x.xp_amount,0),150);
const feed=must('actual feed reward',await admin.from('activity_feed').select('user_id,media_id,xp_earned'));
assert.deepEqual(feed,[{user_id:skater.id,media_id:row.id,xp_earned:50}]);
assert.equal(must('legacy identities remain absent',await admin.from('users').select('id')).length,0);
console.log('PASS: profile-only real Auth/Storage/PostgREST challenge submission, ten real API judges, approved completion, 11 applied XP rewards, verified feed, fresh-login persistence');
