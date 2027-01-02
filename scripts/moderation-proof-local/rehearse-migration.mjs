import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const {API_URL,DB_URL,ANON_KEY,SERVICE_ROLE_KEY,STATE}=process.env;
assert.equal(new URL(API_URL).origin,'http://127.0.0.1:54321');
assert.equal(new URL(DB_URL).hostname,'127.0.0.1');
assert.equal(new URL(DB_URL).port,'54322');
const client=(key=ANON_KEY)=>createClient(API_URL,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const service=client(SERVICE_ROLE_KEY);
const ok=({data,error})=>{assert.ifError(error);return data;};
async function login(a){const c=client();assert.equal(ok(await c.auth.signInWithPassword({email:a.email,password:a.password})).user.id,a.id);return c;}
async function account(role='user',claimed='user'){
 const email=randomUUID()+'@example.test',password=randomUUID()+'Aa1!';
 const {user}=ok(await service.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role},user_metadata:{role:claimed}}));
 ok(await service.from('profiles').insert({id:user.id}));return {id:user.id,email,password};
}
const stage=process.argv[2];assert(['baseline','unchanged','final'].includes(stage));
const reports=c=>c.from('user_reports'), clips=c=>c.from('skatetv_clips'), blocks=c=>c.from('blocked_users');
const read=(c,id)=>clips(c).select('id').eq('id',id);
const report=(c,a,b,clip=null)=>c.rpc('report_user',{p_reporter_id:a.id,p_reported_user_id:b.id,p_report_type:'spam',p_reason:'synthetic report',p_context:clip?'skatetv_clip':null,p_context_id:clip});
const hide=(c,id,hidden)=>c.rpc('set_skatetv_clip_hidden',{p_report_id:id,p_hidden:hidden});
if(stage==='baseline'){
 const [a,b,m,f]=await Promise.all([account(),account(),account('admin'),account('user','admin')]);
 const [actor,subject]=await Promise.all([login(a),login(b)]);
 const ca=randomUUID(),cb=randomUUID(),own=randomUUID();
 ok(await clips(service).insert([{id:ca,user_id:b.id,video_url:'https://example.invalid/a.mp4'},{id:cb,user_id:b.id,video_url:'https://example.invalid/b.mp4'},{id:own,user_id:a.id,video_url:'https://example.invalid/o.mp4'}]));
 const historical=ok(await reports(service).insert({reporter_id:a.id,reported_user_id:b.id,report_type:'spam',reason:'fixture historical',status:'reviewed',moderator_id:m.id,moderator_notes:'fixture confidential',reviewed_at:new Date().toISOString()}).select('*').single());
 const outgoing=ok(await reports(subject).insert({reporter_id:b.id,reported_user_id:f.id,report_type:'spam',reason:'fixture outgoing'}).select('id').single());
 const block=ok(await blocks(actor).insert({user_id:a.id,blocked_user_id:b.id}).select('id').single());
 const oldReport=ok(await report(actor,a,b,ca));
 assert.equal(ok(await report(actor,a,b,cb)),oldReport);
 assert.equal(ok(await reports(subject).select('moderator_notes').eq('id',historical.id).single()).moderator_notes,'fixture confidential');
 assert.deepEqual(ok(await read(actor,ca)),[{id:ca}]);
 const counters=ok(await clips(service).select('id,likes,views,stomped_votes,bail_votes').order('id'));
 await writeFile(STATE,JSON.stringify({a,b,m,f,ca,cb,own,historical,outgoing,block,oldReport,counters}),{mode:0o600});
 console.log('PASS baseline existing incoming disclosure, old dedupe and pre-existing block');
}else{
 const {a,b,m,f,ca,cb,own,historical,outgoing,block,oldReport,counters}=JSON.parse(await readFile(STATE,'utf8'));
 const [actor,subject,admin,forged]=await Promise.all([login(a),login(b),login(m),login(f)]);
 assert.deepEqual(ok(await reports(service).select('*').eq('id',historical.id).single()),historical);
 assert.deepEqual(ok(await clips(service).select('id,likes,views,stomped_votes,bail_votes').order('id')),counters);
 assert.equal(ok(await blocks(actor).select('id').eq('id',block.id).single()).id,block.id);
 if(stage==='unchanged'){
  assert.equal(ok(await reports(subject).select('moderator_notes').eq('id',historical.id).single()).moderator_notes,'fixture confidential');
  assert.deepEqual(ok(await read(actor,ca)),[{id:ca}]);
  assert.equal(ok(await report(actor,a,b,cb)),oldReport);
  console.log('PASS unchanged policies and existing rows after intentional migration failure');
 }else{
  assert.deepEqual(ok(await reports(subject).select('id').eq('id',historical.id)),[]);
  const oldList=ok(await reports(subject).select('id').or('reporter_id.eq.'+b.id+',reported_user_id.eq.'+b.id));
  assert.deepEqual(oldList,[{id:outgoing.id}]);
  assert.deepEqual(ok(await reports(admin).select('*').eq('id',historical.id).single()),historical);
  assert.deepEqual(ok(await read(actor,ca)),[]);assert.deepEqual(ok(await read(subject,own)),[]);
  assert.equal((await actor.rpc('toggle_skatetv_like',{p_clip_id:ca})).error?.code,'P0001');
  assert.equal((await actor.rpc('record_skatetv_view',{p_clip_id:ca})).error?.code,'P0001');
  assert.deepEqual(ok(await blocks(actor).delete().eq('id',block.id).select('id')),[block]);
  const fresh=await login(a);assert.deepEqual(ok(await read(fresh,ca)),[{id:ca}]);
  const ra=ok(await report(fresh,a,b,ca));assert.equal(ra,oldReport);
  const rb=ok(await report(fresh,a,b,cb));assert.notEqual(ra,rb);
  assert.equal(ok(await report(await login(a),a,b,cb)),rb);
  assert.equal((await report(fresh,a,b,own)).error?.code,'P0001');
  assert.deepEqual(ok(await reports(subject).select('id').eq('id',rb)),[]);
  let response;
  for(let i=0;i<30;i++){response=await admin.rpc('get_skatetv_clip_moderation',{p_report_id:rb});if(response.error?.code!=='PGRST202')break;await new Promise(r=>setTimeout(r,500));}
  assert.deepEqual(ok(response),{clip_id:cb,hidden:false});
  assert.equal((await hide(forged,rb,true)).error?.code,'42501');
  assert.equal((await hide(fresh,rb,true)).error?.code,'42501');
  assert.deepEqual(ok(await hide(admin,rb,true)),{clip_id:cb,hidden:true});
  assert.deepEqual(ok(await read(await login(a),cb)),[]);
  assert.deepEqual(ok(await read(await login(b),cb)),[{id:cb}]);
  assert.equal((await fresh.rpc('record_skatetv_view',{p_clip_id:cb})).error?.code,'P0001');
  assert.ok((await fresh.schema('skatetv_private').from('clip_moderation').select('*')).error);
  assert.deepEqual(ok(await hide(await login(m),rb,false)),{clip_id:cb,hidden:false});
  assert.deepEqual(ok(await read(await login(a),cb)),[{id:cb}]);
  assert.deepEqual(ok(await clips(service).select('id,likes,views,stomped_votes,bail_votes').order('id')),counters);
  console.log('PASS actual atomic migration: existing rows/counters, old outgoing list, private reports, persisted reciprocal blocks, clip-specific dedupe and moderator hide/restore');
 }
}
