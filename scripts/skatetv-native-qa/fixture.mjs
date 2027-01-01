import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {readFile,writeFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';
assert.equal(new URL(process.env.API_URL).origin,'http://127.0.0.1:54321');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const must=(name,r)=>{assert.equal(r.error,null,name+': '+r.error?.message);return r.data;};
const stage=process.argv[2];
if(stage==='seed'){
 const admin=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,opts);const state={};
 for(const role of ['owner','peer']){
  const username='qa_native_'+role,email=randomUUID()+'@example.invalid',password='QAFixture'+randomUUID().replaceAll('-','')+'9';
  const {user}=must('synthetic Auth',await admin.auth.admin.createUser({email,password,email_confirm:true}));
  must('profile',await admin.from('profiles').insert({id:user.id,username,skill_level:'beginner'}));state[role]={id:user.id,username,email,password};
 }
 await writeFile(process.env.FIXTURE_STATE,JSON.stringify(state),{mode:0o600});
}else{
 const state=JSON.parse(await readFile(process.env.FIXTURE_STATE,'utf8'));const actor=state[stage.split("-")[0]];assert(actor);
 const c=createClient(process.env.API_URL,process.env.ANON_KEY,opts);must('fresh Auth',await c.auth.signInWithPassword({email:actor.email,password:actor.password}));
 if(stage==='peer-block'||stage==='peer-unblock'){
  const rows=must('authenticated block persistence',await c.from('blocked_users').select('user_id,blocked_user_id').eq('user_id',actor.id));
  const feed=must('authenticated clip visibility',await c.from('skatetv_clips').select('id').eq('title','QA Native MP4'));
  if(stage==='peer-block'){assert.deepEqual(rows,[{user_id:actor.id,blocked_user_id:state.owner.id}]);assert.deepEqual(feed,[]);}
  else{assert.deepEqual(rows,[]);assert.equal(feed.length,1);}
  console.log('PASS native persisted '+stage+' and matching REST visibility');process.exit(0);
 }
 if(stage==='peer-report'){
  const reports=must('report readback',await c.from('user_reports').select('id,reporter_id,reported_user_id,context,context_id,reason,status').eq('reporter_id',actor.id));
  const feed=must('reported clip readback',await c.from('skatetv_clips').select('id').eq('title','QA Native MP4').single());
  assert.equal(reports.length,1);const row=reports[0];assert.equal(row.reported_user_id,state.owner.id);assert.equal(row.context,'skatetv_clip');assert.equal(row.context_id,feed.id);assert.equal(row.reason,'QA native report');assert.equal(row.status,'pending');
  const owner=createClient(process.env.API_URL,process.env.ANON_KEY,opts);must('fresh owner Auth',await owner.auth.signInWithPassword({email:state.owner.email,password:state.owner.password}));
  assert.deepEqual(must('report subject privacy',await owner.from('user_reports').select('id').eq('id',row.id)),[]);
  console.log('PASS native ordinary report exact clip readback and subject privacy');process.exit(0);
 }
 const clip=must('clip row readback',await c.from('skatetv_clips').select('*,profiles!skatetv_clips_user_id_fkey(username)').eq('title','QA Native MP4').single());
 assert.equal(clip.user_id,state.owner.id);assert.equal(clip.profiles.username,state.owner.username);assert.equal(clip.review_status,'unreviewed');assert.equal(clip.featured,false);
 const url=new URL(clip.video_url);assert.equal(url.origin,'http://10.0.2.2:54321');assert(url.pathname.includes('/clips/'+state.owner.id+'/'));
 const local=new URL(url.pathname,process.env.API_URL);const response=await fetch(local);assert(response.ok);assert.equal(response.headers.get('content-type')?.split(';')[0],'video/mp4');
 const bytes=Buffer.from(await response.arrayBuffer());assert(bytes.length>0);
 // Picker editing can re-encode. Verify bytes directly if unchanged; otherwise require actual decodable H.264 and an adequate duration.
 const original=await readFile(process.env.FIXTURE_VIDEO);if(!bytes.equals(original)){
 const received=join(process.env.EVIDENCE_DIR,'actual-picker-output.mp4');await writeFile(received,bytes);
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',received],{encoding:'utf8'}));
 assert(probe.streams.some(s=>s.codec_type==='video'&&s.codec_name==='h264'));assert(Number(probe.format.duration)>=1&&Number(probe.format.duration)<=5);
 execFileSync('ffmpeg',['-v','error','-i',received,'-f','null','-']);
 console.log('PASS actual picker re-encoded video playable by decoder');
 }else console.log('PASS exact uploaded bytes equal source MP4');
 if(stage==='peer'){assert.equal(clip.views,1);const viewed=must('peer view readback',await c.from('skatetv_views').select('clip_id,user_id').eq('clip_id',clip.id).single());assert.equal(viewed.user_id,actor.id);}
 else assert.equal(clip.views,0);
}

