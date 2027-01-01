// Real static Expo web app against an isolated Supabase, no live accounts.
import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';import {createServer} from 'node:http';import {join,resolve,extname} from 'node:path';import {randomUUID} from 'node:crypto';
const require=createRequire('/tmp/sq-playwright/package.json');const {chromium,webkit,devices}=require('playwright');
const root=resolve(process.env.CHECKOUT,'dist');const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'};
const server=createServer(async(req,res)=>{try{const raw=new URL(req.url,'http://127.0.0.1').pathname;let p=resolve(root,'.'+decodeURIComponent(raw));assert(p===root||p.startsWith(root+'/'));if(raw==='/')p=join(root,'index.html');else if(!extname(p)){try{const s=await stat(p);if(s.isDirectory())p=join(p,'index.html');}catch{p+='.html';}}const data=await readFile(p);res.writeHead(200,{'Content-Type':mime[extname(p)]??'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end('Not found');}});await new Promise(ok=>server.listen(4173,'127.0.0.1',ok));
const base='http://127.0.0.1:4173';
assert.equal(new URL(process.env.API_URL).origin,'http://127.0.0.1:54321');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const service=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,opts);
const must=(name,r)=>{assert.equal(r.error,null,name+': '+r.error?.message);return r.data;};
const evidence='/tmp/skq-moderation-web-evidence';await mkdir(evidence,{recursive:true});
async function account(username,role){
 const email=randomUUID()+'@example.invalid',password='QAFixture'+randomUUID()+'9';
 const {user}=must('create synthetic auth',await service.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role}}));
 must('seed profile',await service.from('profiles').insert({id:user.id,username,skill_level:'beginner',role}));
 const client=createClient(process.env.API_URL,process.env.ANON_KEY,opts);
 must('fresh Auth',await client.auth.signInWithPassword({email,password}));
 return {id:user.id,email,password,client};
}
const [moderator,viewer,uploader]=await Promise.all([account('QAModerator','admin'),account('QAViewer','user'),account('QAUploader','user')]);
const clipId=randomUUID(),reportId=randomUUID();
must('seed synthetic clip',await service.from('skatetv_clips').insert({id:clipId,user_id:uploader.id}));
must('seed reviewed clip report',await service.from('user_reports').insert({id:reportId,reporter_id:viewer.id,reported_user_id:uploader.id,report_type:'spam',reason:'Synthetic moderator UI proof',context:'skatetv_clip',context_id:clipId,status:'reviewed',moderator_id:moderator.id,reviewed_at:new Date().toISOString()}));
async function open(type,device,actor,name,fn,route='/moderation-queue'){
 const browser=await type.launch({headless:true});try{
 const page=await browser.newPage(device);page.setDefaultTimeout(45000);
 try{
 await page.goto(base+route);
 await page.getByPlaceholder('Email').fill(actor.email);await page.getByPlaceholder('Password').fill(actor.password);
 await page.getByText('Sign In',{exact:true}).click();
 await page.waitForURL(u=>u.pathname===route,{timeout:45000});
 await fn(page);
 await page.screenshot({path:join(evidence,name+'.png'),mask:[page.locator('input,textarea')]});
 }catch(e){await page.screenshot({path:join(evidence,name+'-terminal.png'),mask:[page.locator('input,textarea')]}).catch(()=>{});await writeFile(join(evidence,name+'-terminal.txt'),(await page.locator('body').innerText().catch(()=>'' )).replaceAll(actor.email,'[redacted]').replaceAll(actor.password,'[redacted]'));throw e;}
 }finally{await browser.close();}
}
const readClip=async(actor)=>must('fresh authenticated clip read',await actor.client.from('skatetv_clips').select('id').eq('id',clipId));
const state=async()=>must('admin state readback',await moderator.client.rpc('get_skatetv_clip_moderation',{p_report_id:reportId}));
async function getClip(page){
 await page.getByText('User Reports',{exact:true}).waitFor();
 await page.getByText('No pending user reports.',{exact:true}).waitFor();
 await page.getByText('SkateTV reports',{exact:true}).click();
 await page.getByText('Synthetic moderator UI proof',{exact:true}).waitFor();
 await page.getByText('Report status: reviewed',{exact:true}).waitFor();
 // Dismiss the real PWA install guide if present; no forced clicks or storage overrides.
 const guide=page.getByRole('alert',{name:'Install SkateQuest'});
 if(await guide.isVisible()){
  await guide.getByText('Not now',{exact:true}).click();
  await guide.waitFor({state:'hidden'});
 }
 await page.getByText('Check clip visibility',{exact:true}).click();
}
try{
 await open(chromium,{viewport:{width:900,height:850}},viewer,'ordinary-denied',async page=>{
  await page.getByText('Access Denied',{exact:true}).waitFor();
  assert.equal(await page.getByText('Check clip visibility',{exact:true}).count(),0);
 });
 await open(chromium,{viewport:{width:900,height:850}},moderator,'admin-hide',async page=>{
  await getClip(page);await page.getByText('Not hidden by moderation',{exact:true}).waitFor();
  await page.getByText('Hide clip',{exact:true}).click();
  assert.equal((await state()).hidden,false);
  await page.getByText('Confirm hide',{exact:true}).click();
  await page.getByText('Hidden from other skaters',{exact:true}).waitFor();
  assert.equal((await state()).hidden,true);assert.deepEqual(await readClip(viewer),[]);assert.deepEqual(await readClip(uploader),[{id:clipId}]);
 });
 await open(webkit,devices['iPhone 13'],moderator,'admin-restore-mobile-webkit',async page=>{
  await getClip(page);await page.getByText('Hidden from other skaters',{exact:true}).waitFor();
  await page.getByText('Restore clip',{exact:true}).click();
  await page.getByText('Confirm restore',{exact:true}).click();
  await page.getByText('Not hidden by moderation',{exact:true}).waitFor();
  assert.equal((await state()).hidden,false);assert.deepEqual(await readClip(viewer),[{id:clipId}]);
 });
 // Two same-owner clips must produce two distinct report IDs via the ordinary user UI.
 const a=randomUUID(),b=randomUUID();
 must('seed two report targets',await service.from('skatetv_clips').insert([
  {id:a,user_id:uploader.id,title:'Synthetic report target A',created_at:'2026-12-31T23:59:00Z'},
  {id:b,user_id:uploader.id,title:'Synthetic report target B',created_at:'2026-12-31T23:58:00Z'}
 ]));
 // Retain the real spotlight vote junction; prove the original unhinted
 // embed fails against this catalog, then verify the exact creator relationship.
 const ambiguous=await viewer.client.from('skatetv_clips').select('id,profiles(username)').eq('id',a);
 assert.equal(ambiguous.error?.code,'PGRST201');
 const authors=must('exact author FK readback',await viewer.client.from('skatetv_clips').select('id,profiles!skatetv_clips_user_id_fkey(username)').in('id',[a,b]));
 assert.equal(authors.length,2);assert(authors.every(row=>row.profiles?.username==='QAUploader'));
 console.log('PASS real PostgREST ambiguous embed regression: legacy PGRST201, explicit direct creator FK resolves both clips');
 // Remove the old fixture clip after its hide/restore assertions; it is not a report target.
 must('remove old synthetic clip',await service.from('skatetv_clips').delete().eq('id',clipId));
 await open(webkit,devices['iPhone 13'],viewer,'ordinary-clip-reports-mobile-webkit',async page=>{
  await page.getByText('Synthetic report target A',{exact:true}).waitFor();
  await page.getByText('Synthetic report target B',{exact:true}).waitFor();
  const guide=page.getByRole('alert',{name:'Install SkateQuest'});
  if(await guide.isVisible()){await guide.getByText('Not now',{exact:true}).click();await guide.waitFor({state:'hidden'});}
  for(const [title,detail] of [['Synthetic report target A','Synthetic report reason A'],['Synthetic report target B','Synthetic report reason B']]){
   await page.getByText('Report clip',{exact:true}).first().click();
   const formTitle=page.getByText('Report this clip',{exact:true});
   await formTitle.waitFor();
   // The opened form repeats the title of the specific clip.
   assert.equal(await page.getByText(title,{exact:true}).count(),2);
   await page.getByText('Spam',{exact:true}).click();
   await page.getByLabel('Report details',{exact:true}).fill(detail);
   await page.getByText('Submit clip report',{exact:true}).click();
   await page.getByText('Clip report confirmed. Moderators can review it.',{exact:true}).last().waitFor();
   await page.getByText('Report this clip',{exact:true}).waitFor({state:'hidden'});
  }
 },'/skate-tv');
 const reports=must('admin exact report readback',await moderator.client.from('user_reports').select('id,reporter_id,reported_user_id,context,context_id,status,reason').eq('reporter_id',viewer.id).eq('context','skatetv_clip').in('context_id',[a,b]).order('context_id'));
 assert.equal(reports.length,2);assert.notEqual(reports[0].id,reports[1].id);
 for(const [id,reason] of [[a,'Synthetic report reason A'],[b,'Synthetic report reason B']]){
  const row=reports.find(x=>x.context_id===id);assert.equal(row?.reason,reason);assert.equal(row?.status,'pending');assert.equal(row?.reported_user_id,uploader.id);
 }
 const subjectRows=must('subject private report readback',await uploader.client.from('user_reports').select('id').in('context_id',[a,b]));
 assert.deepEqual(subjectRows,[]);
 const own=randomUUID();
 must('seed viewer clip',await service.from('skatetv_clips').insert({id:own,user_id:viewer.id,title:'Synthetic viewer clip'}));
 const peerRead=async(actor,ids)=>must('authenticated reciprocal clip read',await actor.client.from('skatetv_clips').select('id').in('id',ids));
 const ownBlocks=async()=>must('viewer persisted block read',await viewer.client.from('blocked_users').select('user_id,blocked_user_id').eq('user_id',viewer.id));
 assert.equal((await peerRead(viewer,[a,b])).length,2);
 assert.deepEqual(await peerRead(uploader,[own]),[{id:own}]);
 async function dismissGuide(page){
  const guide=page.getByRole('alert',{name:'Install SkateQuest'});
  if(await guide.isVisible()){await guide.getByText('Not now',{exact:true}).click();await guide.waitFor({state:'hidden'});}
 }
 await open(chromium,{viewport:{width:900,height:850}},viewer,'ordinary-block-chromium',async page=>{
  await page.getByText('Synthetic report target A',{exact:true}).waitFor();
  await page.getByText('Synthetic report target B',{exact:true}).waitFor();
  await dismissGuide(page);
  await page.getByText('Block skater',{exact:true}).first().click();
  assert.deepEqual(await ownBlocks(),[]);
  await page.getByText('Confirm block',{exact:true}).click();
  await page.getByText('Blocked skaters (1)',{exact:true}).waitFor();
  await page.getByText('Synthetic report target A',{exact:true}).waitFor({state:'hidden'});
  await page.getByText('Synthetic report target B',{exact:true}).waitFor({state:'hidden'});
  await page.getByText('Synthetic viewer clip',{exact:true}).waitFor();
  assert.deepEqual(await ownBlocks(),[{user_id:viewer.id,blocked_user_id:uploader.id}]);
  assert.deepEqual(await peerRead(viewer,[a,b]),[]);
  assert.deepEqual(await peerRead(uploader,[own]),[]);
  assert.deepEqual(must('peer cannot list private blocks',await uploader.client.from('blocked_users').select('id').eq('user_id',viewer.id)),[]);
 },'/skate-tv');
 await open(webkit,devices['iPhone 13'],viewer,'ordinary-unblock-fresh-webkit',async page=>{
  await page.getByText('Synthetic viewer clip',{exact:true}).waitFor();
  await page.getByText('Blocked skaters (1)',{exact:true}).waitFor();
  assert.equal(await page.getByText('Synthetic report target A',{exact:true}).count(),0);
  await dismissGuide(page);
  await page.getByText('Blocked skaters (1)',{exact:true}).click();
  await page.getByText('Unblock skater',{exact:true}).click();
  assert.equal((await ownBlocks()).length,1);
  await page.getByText('Confirm unblock',{exact:true}).click();
  await page.getByText('Blocked skaters (0)',{exact:true}).waitFor();
  await page.getByText('Synthetic report target A',{exact:true}).waitFor();
  await page.getByText('Synthetic report target B',{exact:true}).waitFor();
  assert.deepEqual(await ownBlocks(),[]);
  assert.equal((await peerRead(viewer,[a,b])).length,2);
  assert.deepEqual(await peerRead(uploader,[own]),[{id:own}]);
 },'/skate-tv');
 console.log('PASS ordinary Chromium block and fresh mobile WebKit unblock, owner row readback and reciprocal REST visibility, subject block privacy, own clip retained');
 console.log('PASS ordinary login access denial, reviewed clip report, real Chromium hide and mobile WebKit fresh login restore, authenticated feed readback and uploader access; real mobile WebKit reports on two same-owner clips, exact distinct pending admin readback, subject privacy');

}finally{server.close();}
