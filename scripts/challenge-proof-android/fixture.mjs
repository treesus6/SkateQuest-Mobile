import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const api = new URL(process.env.API_URL || '');
assert(api.protocol === 'http:' && api.hostname === '127.0.0.1' && api.port === '54321' && api.pathname === '/', 'Only disposable runner-local API permitted');
assert(process.env.ANON_KEY && process.env.SERVICE_ROLE_KEY);
const host = api.origin, deviceHost = 'http://10.0.2.2:54321';
const require = createRequire(join(process.env.CHECKOUT || process.cwd(),'package.json'));
const { createClient } = require('@supabase/supabase-js');
const opts = { auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false} };
const admin = createClient(host,process.env.SERVICE_ROLE_KEY,opts);
const must = (label,r) => { assert.equal(r.error,null,label+': '+(r.error?.message||''));return r.data;};
const fresh = () => createClient(host,process.env.ANON_KEY,opts);
const fixtureFile=process.env.FIXTURE_STATE;
assert(fixtureFile && fixtureFile.startsWith('/tmp/'),'Use a private runner temp directory');
const evidenceDir = process.env.EVIDENCE_DIR || '/tmp/skq-proof-android-evidence';
const step=process.argv[2];
const digest=b=>createHash('sha256').update(b).digest('hex');

async function freshLogin(data) {
  const c=fresh();
  const signin=must('distinct API auth login for read-back',await c.auth.signInWithPassword({email:data.email,password:data.password}));
  assert.equal(signin.user.id,data.skater);
  assert.equal(must('read-back identity',await c.auth.getUser()).user.id,data.skater);
  return c;
}
if(step==='seed'){
  const suffix=randomUUID().replaceAll('-','').slice(0,16);
  const password='SqProofQA42'+suffix;
  const email='sqproof'+suffix+'@example.invalid';
  const makeUser=async(email,username)=>{
    const u=must('create synthetic Auth account',await admin.auth.admin.createUser({email,password,email_confirm:true})).user;
    must('seed profile',await admin.from('profiles').insert({id:u.id,username,display_name:username}));
    // Match deployed identity shape: auth.users + profiles, no legacy public.users row.
    const legacy=must('check absence of legacy user',await admin.from('users').select('id').eq('id',u.id));
    assert.equal(legacy.length,0,'profile-only fixture must not seed legacy identity');
    return u.id;
  };
  const skater=await makeUser(email,'sq_native_qa');
  const other=await makeUser('sqowner'+suffix+'@example.invalid','sq_native_owner');
  const bounty=randomUUID(), challenge=randomUUID(), missionChallenge=randomUUID(), mission=randomUUID();
  must('seed official bounty',await admin.from('bounties').insert({id:bounty,created_by:other,trick_name:'Ollie',park_name:'Synthetic QA Park',description:'Synthetic native bounty QA only',status:'open',is_official:true,official_key:'native_qa_'+suffix,difficulty:'beginner'}));
  must('seed challenge',await admin.from('challenges').insert([
    {id:challenge,title:'Native QA Ollie challenge',trick:'Ollie',challenge_type:'DAILY',challenger_id:null,description:'Synthetic public challenge upload only'},
    {id:missionChallenge,title:'Native QA upload progress',trick:'Ollie',challenge_type:'DAILY',requirement_type:'upload_clip',challenger_id:null},
  ]));
  must('seed upload mission',await admin.from('user_missions').insert({id:mission,user_id:skater,challenge_id:missionChallenge,progress_target:100}));
  // No media inserts or RPC calls from seed/admin; subsequent writes must originate in the app.
  const data={email,password,skater,other,bounty,challenge,mission};
  await writeFile(fixtureFile,JSON.stringify(data),{mode:0o600,flag:'wx'});
  console.log('Seeded profile-only synthetic Auth accounts and public proof targets (no legacy users, media or submissions).');
}else{
  const data=JSON.parse(await readFile(fixtureFile,'utf8'));
  const c=await freshLogin(data);
  const ms=must('media read back',await c.from('media').select('*').eq('user_id',data.skater).order('created_at',{ascending:true}));
  const bs=must('bounty proofs read back',await c.from('bounty_submissions').select('*').eq('user_id',data.skater));
  const cs=must('challenge proofs read back',await c.from('challenge_submissions').select('*').eq('user_id',data.skater));
  const comps=must('challenge completion read back',await c.from('challenge_completions').select('*').eq('user_id',data.skater));
  const targetCount=step==='before'?0:step==='after-bounty'||step==='restart-bounty'?1:step==='after-challenge'||step==='restart-both'?2:NaN;
  assert(Number.isFinite(targetCount),'unknown readback stage');
  assert.equal(ms.length,targetCount,'must be exactly actual Android media writes');
  assert.equal(bs.length,targetCount>0?1:0);
  assert.equal(cs.length,targetCount>1?1:0);
  assert.equal(comps.length,targetCount>1?1:0);
  const mission=must('mission progress from actual media writes',await c.from('user_missions').select('status,progress_current').eq('id',data.mission).single());
  assert.equal(mission.status,'active'); assert.equal(mission.progress_current,targetCount);
  const events=must('mission events readback',await c.from('mission_progress_events').select('event_key').eq('user_mission_id',data.mission));
  assert.deepEqual(events.map(x=>x.event_key).sort(),ms.map(x=>'media:'+x.id).sort());
  const rewards=must('XP ledger readback',await c.from('xp_reward_ledger').select('id').eq('user_id',data.skater));
  assert.equal(rewards.length,0,'pending proof must not grant reward');
  const bucket=c.storage.from('skatetv-clips');
  const original=await readFile(process.env.FIXTURE_VIDEO);
  const proofRows=[];
  for(const media of ms){
    assert.equal(media.type,'video');assert.equal(media.trick_name,'Ollie');
    // Device URL must be exactly the emulator-local backend; only rewrite its origin for runner checks.
    const u=new URL(media.url);
    assert.equal(u.origin,deviceHost);
    const prefix='/storage/v1/object/public/skatetv-clips/';
    assert(u.pathname.startsWith(prefix));
    const path=decodeURIComponent(u.pathname.slice(prefix.length));
    assert.match(path,new RegExp('^user_videos/'+data.skater+'/[0-9]+\\.mp4$'));
    const downloaded=must('actual private runner storage download',await bucket.download(path));
    const bytes=Buffer.from(await downloaded.arrayBuffer());assert.equal(media.file_size,bytes.length);
    const res=await fetch(host+u.pathname);assert.equal(res.status,200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
    const exact=bytes.equals(original);
    // Expo's native picker may rewrite the container; insist on an actual video
    // and exact decoded pixels rather than claiming byte identity when transcoded.
    const local=join(evidenceDir,media.id+'.mp4');
    await writeFile(local,bytes);
    const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,codec_name:format=duration','-of','json',local],{encoding:'utf8'});
    assert.equal(probe.status,0,probe.stderr);const info=JSON.parse(probe.stdout);
    assert(info.streams?.[0]?.width>0 && info.streams?.[0]?.height>0);
    assert(Number(info.format?.duration)>0);
    if(!exact){
      const frameMd5=p=>{
        const r=spawnSync('ffmpeg',['-v','error','-i',p,'-map','0:v:0','-vf','scale=160:160,format=yuv420p','-f','framemd5','-'],{encoding:'utf8'});
        assert.equal(r.status,0,r.stderr);
        return r.stdout.split('\n').filter(x=>x&&!x.startsWith('#')).map(x=>x.split(',').at(-1).trim());
      };
      assert.deepEqual(frameMd5(local),frameMd5(process.env.FIXTURE_VIDEO),'picker output must preserve all original decoded pixels');
    }
    proofRows.push({id:media.id,url:media.url,bytes:bytes.length,sha256:digest(bytes),exactSourceBytes:exact});
  }
  if(targetCount>0){
    const br=bs[0];assert.equal(br.bounty_id,data.bounty);assert.equal(br.status,'PENDING');assert.equal(br.user_id,data.skater);assert(proofRows.some(m=>m.id===br.media_id&&m.url===br.video_url));
    const visible=must('official bounty filtered after pending proof',await c.from('bounties').select('id').eq('id',data.bounty));
    assert.equal(visible.length,0);
  }
  if(targetCount>1){
    const cr=cs[0],br=bs[0],comp=comps[0];assert.equal(cr.challenge_id,data.challenge);assert.equal(cr.status,'PENDING');assert.equal(cr.user_id,data.skater);assert(cr.video_url!==br.video_url&&proofRows.some(m=>m.url===cr.video_url));
    assert.equal(comp.challenge_id,data.challenge);assert.equal(comp.video_url,cr.video_url);assert.equal(comp.completed,false);assert.equal(comp.verified,false);
    const feed=must('actual challenge social feed row',await c.from('activity_feed').select('user_id,media_id,xp_earned,activity_type').eq('user_id',data.skater));
    assert.equal(feed.length,1);assert.equal(feed[0].activity_type,'media_uploaded');assert.equal(feed[0].xp_earned,0);
    assert(proofRows.some(m=>m.url===cr.video_url && m.id===feed[0].media_id));
  }
  if(step.startsWith('restart')){
    const prior=JSON.parse(await readFile(join(evidenceDir,step==='restart-bounty'?'after-bounty.json':'after-challenge.json'),'utf8'));
    assert.deepEqual(proofRows,prior.media,'actual proof bytes and IDs persist after process restart/relogin');
  }
  await writeFile(join(evidenceDir,step+'.json'),JSON.stringify({stage:step,media:proofRows,bounty:bs.map(x=>({id:x.id,status:x.status})),challenge:cs.map(x=>({id:x.id,status:x.status})),challengeUnverified:comps.every(x=>!x.completed&&!x.verified),missionProgress:targetCount,rewards:rewards.length},null,2));
  console.log('PASS Android-write readback '+step+': '+targetCount+' real media object(s), correct PENDING proof(s), trigger count and no reward.');
}
