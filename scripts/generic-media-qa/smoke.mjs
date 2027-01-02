// Real app route, synthetic accounts and real local Auth/Storage/REST only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,resolve,extname} from 'node:path';
import {randomUUID} from 'node:crypto';
const {chromium,webkit,devices}=createRequire('/tmp/sq-playwright/package.json')('playwright');
const root=resolve(process.env.CHECKOUT,'dist');
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'};
const server=createServer(async(req,res)=>{try{const raw=new URL(req.url,'http://127.0.0.1').pathname;let p=resolve(root,'.'+decodeURIComponent(raw));assert(p===root||p.startsWith(root+'/'));if(raw==='/')p=join(root,'index.html');else if(!extname(p)){try{const s=await stat(p);if(s.isDirectory())p=join(p,'index.html');}catch{p+='.html';}}const data=await readFile(p);res.writeHead(200,{'Content-Type':mime[extname(p)]??'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end('Not found');}});
const base='http://127.0.0.1:4173';
assert.equal(process.env.API_URL,'http://127.0.0.1:54321');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,opts);
const must=(name,r)=>{assert.equal(r.error,null,name+': '+r.error?.message);return r.data;};
const small=join(process.env.FIXTURE_DIR,'small.mp4'),large=join(process.env.FIXTURE_DIR,'large.mp4');
assert.equal((await stat(large)).size,50_000_001);
const bytes=await readFile(small);
const evidence='/tmp/skq-generic-media-evidence';await mkdir(evidence,{recursive:true});
async function account(username){
 const email=randomUUID()+'@example.invalid',password='QAFixture'+randomUUID()+'9';
 const {user}=must('create synthetic auth',await admin.auth.admin.createUser({email,password,email_confirm:true}));
 must('seed profile',await admin.from('profiles').insert({id:user.id,username,skill_level:'beginner'}));
 return {id:user.id,email,password,username};
}
async function fresh(a){
 const c=createClient(process.env.API_URL,process.env.ANON_KEY,opts);
 assert.equal(must('fresh sign-in',await c.auth.signInWithPassword({email:a.email,password:a.password})).user.id,a.id);
 return c;
}
async function rows(c,a){
 return must('owner media rows',await c.from('media').select('id,user_id,url,type,file_size,caption').eq('user_id',a.id));
}
async function readback(c,a,caption){
 const row=must('media owner row',await c.from('media').select('id,user_id,url,type,file_size,caption').eq('user_id',a.id).eq('caption',caption).single());
 assert.equal(row.type,'video');assert.equal(row.file_size,bytes.length);
 const u=new URL(row.url);assert.equal(u.origin,process.env.API_URL);assert(u.pathname.includes('/user_videos/'+a.id+'/'));
 const res=await fetch(u);assert(res.ok);assert.equal(res.headers.get('content-type')?.split(';')[0],'video/mp4');assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
 const feed=must('feed persisted',await c.from('activity_feed').select('id,media_id,user_id,activity_type,xp_earned').eq('media_id',row.id).single());
 assert.equal(feed.user_id,a.id);assert.equal(feed.activity_type,'media_uploaded');assert.equal(feed.xp_earned,0);
 console.log('PASS exact media row, source bytes, MIME and nonreward feed readback',caption);
 return row;
}
async function pick(page,path){
 const chooser=page.waitForEvent('filechooser');
 await page.getByText('Video from Gallery',{exact:true}).click();
 await(await chooser).setFiles(path);
 await page.getByText('Preview',{exact:true}).waitFor();
}
async function submit(page){
 const dp=page.waitForEvent('dialog');
 const clicking=page.getByText('Upload',{exact:true}).click();
 const dialog=await dp;const msg=dialog.message();await dialog.accept();await clicking;return msg;
}
async function open(browserType,device,a,callback,tag){
 const browser=await browserType.launch({headless:true});try{
 const page=await browser.newPage(device);page.setDefaultTimeout(45000);
 try{
 await page.goto(base+'/upload-media');
 await page.getByPlaceholder('Email').fill(a.email);
 await page.getByPlaceholder('Password').fill(a.password);
 await page.getByText('Sign In',{exact:true}).click();
 await page.waitForURL(u=>u.pathname==='/upload-media',{timeout:45000});
 await page.getByText('Video from Gallery',{exact:true}).waitFor();
 await callback(page);
 await page.screenshot({path:join(evidence,tag+'-success.png'),mask:[page.locator('input,textarea')]});
 }catch(e){
 await page.screenshot({path:join(evidence,tag+'-terminal.png'),mask:[page.locator('input,textarea')]}).catch(()=>{});
 const body=await page.locator('body').innerText().catch(()=> '');
 await writeFile(join(evidence,tag+'-terminal.txt'),body.replaceAll(a.email,'[redacted]').replaceAll(a.password,'[redacted]'));
 throw e;
 }
 }finally{await browser.close();}
}
async function run(browserType,device,a){
 const c=await fresh(a);const tag=browserType.name();
 await open(browserType,device,a,async page=>{
 let writes=0;page.on('request',r=>{const url=new URL(r.url());if(r.method()==='POST'&&(url.pathname.startsWith('/storage/v1/object/')||['/rest/v1/media','/rest/v1/activity_feed'].includes(url.pathname)))writes++;});
 await pick(page,large);
 assert.match(await submit(page),/50 MB/);
 assert.equal(writes,0,'oversize must not contact Storage or write media');
 assert.equal((await rows(c,a)).length,0);
 assert.equal(must('no oversize objects',await c.storage.from('skatetv-clips').list('user_videos/'+a.id)).length,0);
 console.log('PASS actual 50,000,001-byte picker rejected before any write',tag);
 await page.getByText('Change Media',{exact:true}).click();
 await pick(page,small);
 await page.getByPlaceholder('Say something about this...').fill('QA '+tag);
 assert.match(await submit(page),/Media uploaded!/);
 await readback(c,a,'QA '+tag);
 assert.equal(must('one object',await c.storage.from('skatetv-clips').list('user_videos/'+a.id)).length,1);
 },tag);
 const after=await fresh(a);return await readback(after,a,'QA '+tag);
}
await new Promise(ok=>server.listen(4173,'127.0.0.1',ok));
try {
 const a=await account('QAGenericChromium'),b=await account('QAGenericWebKit');
 const first=await run(chromium,{viewport:{width:900,height:800}},a);
 await run(webkit,devices['iPhone 13'],b);
 await readback(await fresh(b),a,'QA chromium');
 const foreign=await (await fresh(b)).storage.from('skatetv-clips').upload('user_videos/'+a.id+'/forged.mp4',bytes,{contentType:'video/mp4'});
 assert(foreign.error,'Foreign owner path must be rejected');
 assert(first.id);
 console.log('PASS fresh peer readback and foreign owner Storage denial');
}finally{await new Promise(ok=>server.close(ok));}
