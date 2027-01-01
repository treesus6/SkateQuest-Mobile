// Real static Expo web app against an isolated Supabase, no live accounts.
import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFile,stat,mkdir,writeFile,truncate} from 'node:fs/promises';import {createServer} from 'node:http';import {join,resolve,extname} from 'node:path';import {randomUUID} from 'node:crypto';
const require=createRequire('/tmp/sq-playwright/package.json');const {chromium,webkit,devices}=require('playwright');
const root=resolve(process.env.CHECKOUT,'dist');const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'};
const server=createServer(async(req,res)=>{try{const raw=new URL(req.url,'http://127.0.0.1').pathname;let p=resolve(root,'.'+decodeURIComponent(raw));assert(p===root||p.startsWith(root+'/'));if(raw==='/')p=join(root,'index.html');else if(!extname(p)){try{const s=await stat(p);if(s.isDirectory())p=join(p,'index.html');}catch{p+='.html';}}const data=await readFile(p);res.writeHead(200,{'Content-Type':mime[extname(p)]??'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end('Not found');}});await new Promise(ok=>server.listen(4173,'127.0.0.1',ok));
const base='http://127.0.0.1:4173';
assert.equal(new URL(process.env.API_URL).origin,'http://127.0.0.1:54321');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,opts);
const must=(name,r)=>{assert.equal(r.error,null,name+': '+r.error?.message);return r.data;};
const actors=[];
for (const username of ['QAChromium','QAWebKit']) {
 const email=randomUUID()+'@example.invalid',password='QAFixture'+randomUUID()+'9';
 const {user}=must('create synthetic auth',await admin.auth.admin.createUser({email,password,email_confirm:true}));
 must('seed profile',await admin.from('profiles').insert({id:user.id,username,skill_level:'beginner'}));
 const client=createClient(process.env.API_URL,process.env.ANON_KEY,opts);
 must('fresh Auth',await client.auth.signInWithPassword({email,password}));
 actors.push({id:user.id,email,password,username,client});
}
const evidence='/tmp/skq-skatetv-web-evidence';await mkdir(evidence,{recursive:true});
async function open(browserType,device,actor,fn,channel){
 const browser=await browserType.launch({headless:true,...(channel?{channel}:{})});try{
 const page=await browser.newPage(device);page.setDefaultTimeout(45000);page.on('dialog',d=>d.accept());
 try{
 await page.goto(base+'/skate-tv');await page.getByPlaceholder('Email').fill(actor.email);await page.getByPlaceholder('Password').fill(actor.password);await page.getByText('Sign In',{exact:true}).click();await page.waitForURL(u=>u.pathname==='/skate-tv',{timeout:45000});await page.getByText('POST CLIP',{exact:true}).waitFor();
 assert.equal(await page.getByText('SKATETV DID NOT LOAD',{exact:true}).count(),0);
 await fn(page);
 }catch(e){await page.screenshot({path:join(evidence,(channel??browserType.name())+'-terminal.png'),mask:[page.locator('input,textarea')]}).catch(()=>{});await writeFile(join(evidence,(channel??browserType.name())+'-terminal.txt'),(await page.locator('body').innerText().catch(()=>'' )).replaceAll(actor.email,'[redacted]').replaceAll(actor.password,'[redacted]'));throw e;}
 }finally{await browser.close();}
}
async function pick(page,file,title){
 await page.getByText('POST CLIP',{exact:true}).click();
 const chooser=page.waitForEvent('filechooser');await page.getByText('CHOOSE A REAL SKATE VIDEO',{exact:true}).click();await(await chooser).setFiles(join(process.env.FIXTURE_DIR,file));
 await page.getByText('VIDEO SELECTED',{exact:true}).waitFor();
 await page.getByPlaceholder('What happened in this clip?').fill(title);await page.getByPlaceholder('Kickflip, boardslide, line…').fill('Ollie');await page.getByPlaceholder('Where did you skate?').fill('Synthetic QA park');
}
async function post(page,actor,file,title,type){
 await pick(page,file,title);
 const inserted=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/rest/v1/skatetv_clips');
 await page.getByText('UPLOAD REAL CLIP',{exact:true}).click();assert((await inserted).ok(),'Clip row insert failed');
 await page.getByText(title,{exact:true}).waitFor();
 const clip=must('owner row readback',await actor.client.from('skatetv_clips').select('*').eq('title',title).single());
 assert.equal(clip.user_id,actor.id);assert.equal(clip.featured,false);assert.equal(clip.views,0);assert.equal(clip.likes,0);assert.equal(clip.review_status,'unreviewed');
 const url=new URL(clip.video_url);assert.equal(url.origin,new URL(process.env.API_URL).origin);assert(url.pathname.includes('/clips/'+actor.id+'/'));
 const resp=await fetch(url);assert(resp.ok);assert.equal(resp.headers.get('content-type')?.split(';')[0],type);assert.deepEqual(Buffer.from(await resp.arrayBuffer()),await readFile(join(process.env.FIXTURE_DIR,file)));
 console.log('PASS owner real picker upload, exact bytes, MIME, profile and row',file);
 return clip;
}
async function playback(page,title,clip){
 await page.reload();await page.getByText(title,{exact:true}).waitFor();
 // Scope to the exact matching clip card, not the first arbitrary feed item.
 const card=page.getByText(title,{exact:true}).locator('xpath=ancestor::div[.//*[text()="WATCH IN APP"]][1]');
 await card.getByText('WATCH IN APP',{exact:true}).click();
 const video=page.locator('video');await video.waitFor();
 await video.evaluate(v=>v.play());await page.waitForFunction(()=>Array.from(document.querySelectorAll('video')).some(v=>v.currentTime>0.35&&v.readyState>=2&&v.videoWidth>0),{},{timeout:15000});
 assert.equal(await video.evaluate(v=>v.currentSrc),clip.video_url);
 await page.getByText('CLOSE PLAYER',{exact:true}).click();console.log('PASS peer feed reload and actual decoded video playback',title);
}
// Independent native HTMLMediaElement control uses the exact uploaded URL, not a
// substituted video or an app mock. Compare same H.264 bitstream in MOV and MP4.
async function rawDecode(page,clip,label){
 const result=await page.evaluate(async url=>{
  const v=document.createElement('video');v.muted=true;v.playsInline=true;
  const types={mov:v.canPlayType('video/quicktime'),mp4:v.canPlayType('video/mp4; codecs="avc1.64000c"')};
  v.src=url;document.body.appendChild(v);
  try{
   await Promise.race([v.play(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('play timeout')),10000))]);
   for(let i=0;i<50;i++){if(v.currentTime>0.35&&v.readyState>=2&&v.videoWidth>0)return {decoded:true,types,time:v.currentTime,width:v.videoWidth};await new Promise(r=>setTimeout(r,200));}
   return {decoded:false,types,error:'no decoded frame/time advance',mediaError:v.error?.code??null};
  }catch(e){return {decoded:false,types,error:e.name+': '+e.message,mediaError:v.error?.code??null};}
  finally{v.pause();v.removeAttribute('src');v.load();v.remove();}
 },clip.video_url);
 console.log('CODEC CONTROL '+label+' '+JSON.stringify(result));
 return result;
}
async function fallback(page,title){
 await page.reload();await page.getByText(title,{exact:true}).waitFor();
 const card=page.getByText(title,{exact:true}).locator('xpath=ancestor::div[.//*[text()="WATCH IN APP"]][1]');
 await card.getByText('WATCH IN APP',{exact:true}).click();
 await page.getByText('This clip couldn’t play on this device. Try another browser or an H.264 MP4 version.',{exact:true}).waitFor({timeout:15000});
 await page.getByText('CLOSE PLAYER',{exact:true}).click();
}
const failed=[];
async function inspectFormat(page,title,clip,label,required){
 const raw=await rawDecode(page,clip,label);
 if(raw.decoded){await playback(page,title,clip);return;}
 // Native decoder failures cannot be passed off as successful playback.
 await fallback(page,title);
 console.log('UNSUPPORTED '+label+': actual decoder failed, app fallback verified');
 if(required)failed.push(label+' did not decode: '+raw.error);
}
try {
 let first,second,mp4;

 await open(chromium,{viewport:{width:900,height:800}},actors[0],async page=>{
 first=await post(page,actors[0],'clip.webm','QA Chromium WebM','video/webm');
 await pick(page,'clip.webm','QA deliberate rejected post');
 const rejected=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/rest/v1/skatetv_clips');
 await page.getByText('UPLOAD REAL CLIP',{exact:true}).click();const response=await rejected;assert(!response.ok());assert.equal((await response.json()).code,'23514');
 await page.getByText('Post rejected. Your uploaded video was removed; please try again.',{exact:true}).waitFor();
 const objects=must('owner storage list',await actors[0].client.storage.from('skatetv-clips').list('clips/'+actors[0].id));assert.equal(objects.length,1);
 const rejectedRows=must('rejected row absent',await actors[0].client.from('skatetv_clips').select('id').eq('title','QA deliberate rejected post'));assert.equal(rejectedRows.length,0);
 console.log('PASS actual CHECK rejection, no orphan object, no rejected row');
 });
 await open(chromium,{viewport:{width:900,height:800}},actors[1],async page=>{await playback(page,'QA Chromium WebM',first);});
 await open(webkit,devices['iPhone 13'],actors[1],async page=>{
 second=await post(page,actors[1],'clip.mov','QA WebKit QuickTime','video/quicktime');
 // WebM decode on this browser may be codec dependent; assert real playback on supported format separately.
 assert.equal(must('peer read of WebM',await actors[1].client.from('skatetv_clips').select('id').eq('id',first.id).single()).id,first.id);
 await page.reload();await page.getByText('QA Chromium WebM',{exact:true}).waitFor();
 await playback(page,'QA WebKit QuickTime',second);
 mp4=await post(page,actors[1],'clip.mp4','QA WebKit H264 MP4','video/mp4');
 await inspectFormat(page,'QA WebKit H264 MP4',mp4,'WebKit H264 MP4',true);
 const search=page.getByPlaceholder('Search loaded clips by creator, trick or spot');
 await search.fill('QAChromium');await page.getByText('QA Chromium WebM',{exact:true}).waitFor();assert.equal(await page.getByText('QA WebKit H264 MP4',{exact:true}).count(),0);
 await search.fill('nonexistent synthetic query');await page.getByText('No matches in the loaded clips. Try a different search.',{exact:true}).waitFor();
 await search.fill('');await page.getByText('QA WebKit H264 MP4',{exact:true}).waitFor();
 console.log('PASS real mobile WebKit search by creator, negative and reset');
 });
 await open(chromium,{viewport:{width:900,height:800}},actors[0],async page=>{
 await inspectFormat(page,'QA WebKit QuickTime',second,'bundled Chromium QuickTime',false);
 await inspectFormat(page,'QA WebKit H264 MP4',mp4,'bundled Chromium H264 MP4',false);
 });
 await open(chromium,{viewport:{width:900,height:800}},actors[0],async page=>{
 await inspectFormat(page,'QA WebKit H264 MP4',mp4,'branded Chrome H264 MP4',true);
 await inspectFormat(page,'QA WebKit QuickTime',second,'branded Chrome QuickTime',true);
 },'chrome');
 await open(chromium,{viewport:{width:900,height:800}},actors[0],async page=>{
 await page.getByText('POST CLIP',{exact:true}).click();
 const chooser=page.waitForEvent('filechooser');await page.getByText('CHOOSE A REAL SKATE VIDEO',{exact:true}).click();await(await chooser).setFiles(join(process.env.FIXTURE_DIR,'invalid.jpg'));
 // Browser picker may reject its file type itself; if handed the file, the app must refuse on submit.
 const selected=await page.getByText('VIDEO SELECTED',{exact:true}).waitFor({timeout:5000}).then(()=>true).catch(()=>false);
 if(selected){await page.getByPlaceholder('What happened in this clip?').fill('QA invalid image');await page.getByText('UPLOAD REAL CLIP',{exact:true}).click();await page.getByText(/Choose an MP4, MOV or WebM video/).waitFor();}
 const objects=must('owner Storage unchanged',await actors[0].client.storage.from('skatetv-clips').list('clips/'+actors[0].id));assert.equal(objects.length,1);assert.equal(must('invalid clip absent',await actors[0].client.from('skatetv_clips').select('id').eq('title','QA invalid image')).length,0);
 console.log('PASS invalid image not uploaded or posted',selected?'app rejected':'picker refused');
 });
 // A real picker payload above the conservative hosted ceiling must never
 // reach the disposable Storage or create a clip row.
 const oversized=join(process.env.FIXTURE_DIR,'oversize.mp4');await writeFile(oversized,await readFile(join(process.env.FIXTURE_DIR,'clip.mp4')));await truncate(oversized,50000001);
 await open(chromium,{viewport:{width:900,height:800}},actors[0],async page=>{
  let attempts=0;page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.startsWith('/storage/v1/object/skatetv-clips/'))attempts++;});
  await pick(page,'oversize.mp4','QA oversize reject');await page.getByText('UPLOAD REAL CLIP',{exact:true}).click();
  await page.getByText(/Choose a clip no larger than 50 MB/).waitFor();
  assert.equal(attempts,0);assert.equal(must('oversized clip row absent',await actors[0].client.from('skatetv_clips').select('id').eq('title','QA oversize reject')).length,0);
  assert.equal(must('oversized clip storage unchanged',await actors[0].client.storage.from('skatetv-clips').list('clips/'+actors[0].id)).length,1);
  console.log('PASS browser actual oversized 50,000,001-byte selected file rejected before Storage or clip insert');
 });
 const attacker=actors[1].client;const foreign=await attacker.storage.from('skatetv-clips').upload('clips/'+actors[0].id+'/foreign.webm',await readFile(join(process.env.FIXTURE_DIR,'clip.webm')),{contentType:'video/webm'});assert(foreign.error,'Foreign owner path accepted');
 const res=await attacker.from('skatetv_clips').insert({user_id:actors[0].id,title:'Forged',video_url:first.video_url,likes:0,views:0,featured:false});assert(res.error,'Foreign clip row accepted');
 const read=await fetch(first.video_url);assert(read.ok);console.log('PASS cross-account owner RLS, real Storage and feed persistence');assert.deepEqual(failed,[],'Required cross-browser decoding still blocked; see codec controls');
}finally{await new Promise(ok=>server.close(ok));}

