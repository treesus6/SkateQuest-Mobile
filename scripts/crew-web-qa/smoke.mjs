// Actual two-engine UI and separate fresh authenticated REST; local fixtures only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,stat,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,resolve,extname} from 'node:path';
import {execFileSync} from 'node:child_process';
const {chromium,webkit,devices}=createRequire('/tmp/sq-playwright/package.json')('playwright');
const {owner,peer}=JSON.parse(await readFile(process.env.FIXTURE_STATE,'utf8'));
assert.equal(new URL(process.env.API_URL).origin,'http://127.0.0.1:54321');
const root=resolve(process.env.CHECKOUT,'dist'), evidence=process.env.EVIDENCE_DIR;
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'};
const server=createServer(async(req,res)=>{try{const raw=new URL(req.url,'http://127.0.0.1').pathname;let p=resolve(root,'.'+decodeURIComponent(raw));assert(p===root||p.startsWith(root+'/'));if(raw==='/')p=join(root,'index.html');else if(!extname(p)){try{const s=await stat(p);if(s.isDirectory())p=join(p,'index.html');}catch{p+='.html';}}const bytes=await readFile(p);res.writeHead(200,{'Content-Type':mime[extname(p)]??'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end('Not found');}});
await new Promise(ok=>server.listen(4173,'127.0.0.1',ok));
const base='http://127.0.0.1:4173',route='/crew';
const browsers=[], pages=[], dialogs=new Map();
const readback=stage=>execFileSync('node',[join(process.env.CHECKOUT,'scripts/crew-web-qa/fixture.mjs'),stage],{stdio:'inherit'});
async function login(browser,device,account,tag){
 const context=await browser.newContext(device);const page=await context.newPage();pages.push({page,tag});page.setDefaultTimeout(30000);
 const entries=[];dialogs.set(page,entries);page.on('dialog',async d=>{entries.push(d.message());await d.accept();});
 await page.goto(base+route);await page.getByPlaceholder('Email').fill(account.email);await page.getByPlaceholder('Password').fill(account.password);await page.getByText('Sign In',{exact:true}).click();await page.waitForURL(u=>u.pathname===route,{timeout:45000});return page;
}
const text=(p,t)=>p.getByText(t,{exact:true});
async function checkpoint(p,tag){await p.screenshot({path:join(evidence,tag+'.png'),mask:[p.locator('input,textarea')]});}
async function leave(p,guard){
 const start=dialogs.get(p).length;
 // The beta banner can reappear after a reload and cover the header action.
 // Dismiss it with its actual accessible button; never force or bypass the click.
 const beta=p.getByRole('button',{name:'Dismiss beta notice',exact:true});
 if(await beta.isVisible()){await beta.click();await beta.waitFor({state:'hidden'});}
 await text(p,'LEAVE').click();
 // Actual user-visible confirmation, never call the RPC from the harness.
 if(!dialogs.get(p).slice(start).some(x=>/Leave crew/i.test(x))){
  const dialog=p.getByText('Leave crew?',{exact:true});
  await dialog.waitFor({timeout:5000});await text(p,'Leave').click();
 }
 if(guard){
  // The native and web paths must surface the backend owner guard and retain membership.
  const message='Transfer ownership or remove the other members before leaving';
  for(let i=0;i<20&&!dialogs.get(p).slice(start).some(x=>x.includes(message));i++)await new Promise(r=>setTimeout(r,250));
  if(!dialogs.get(p).slice(start).some(x=>x.includes(message)))await p.getByText(message,{exact:false}).waitFor({timeout:5000});
  await text(p,'YOUR CREW').waitFor();
 }else await text(p,'FIND OR CREATE A CREW').waitFor();
}
try{
 const a=await chromium.launch({headless:true});browsers.push(a);const b=await webkit.launch({headless:true});browsers.push(b);
 const x=await login(a,{viewport:{width:900,height:800}},owner,'owner');await text(x,'YOUR CREW').waitFor();await text(x,'@'+owner.username+' • YOU').waitFor();readback('before');
 await text(x,'INVITE').click();await x.getByPlaceholder('Search username').fill(peer.username);await text(x,'@'+peer.username).waitFor();
 await text(x,'SEND').click();await text(x,'@'+peer.username).waitFor({state:'hidden'});readback('invited');await checkpoint(x,'owner-invited');
 const y=await login(b,devices['iPhone 13'],peer,'peer');await text(y,'PENDING INVITES').waitFor();await text(y,'Native QA Crew').waitFor();await text(y,'JOIN').click();await text(y,'YOUR CREW').waitFor();await text(y,'@'+owner.username).waitFor();await text(y,'@'+peer.username+' • YOU').waitFor();readback('joined');await checkpoint(y,'peer-joined');
 // Fresh browser contexts prove separate session re-authentication, not just component state.
 const z=await login(a,{viewport:{width:900,height:800}},owner,'fresh-owner');await text(z,'@'+peer.username).waitFor();readback('relaunch');await checkpoint(z,'fresh-owner-roster');
 await leave(z,true);readback('owner-guard');
 await leave(y,false);readback('member-left');
 await z.reload();await text(z,'YOUR CREW').waitFor();await text(z,'@'+peer.username).waitFor({state:'hidden'});
 await leave(z,false);readback('solo-left');await checkpoint(z,'solo-left');
 console.log('PASS real Chromium owner and mobile WebKit peer invite/join/relogin, owner guard, member exit, solo owner exit and fresh Auth REST readbacks.');
}catch(e){
 for(const {page,tag} of pages){
  await checkpoint(page,tag+'-terminal').catch(()=>{});
  let body=await page.locator('body').innerText().catch(()=> '');
  for(const a of [owner,peer])body=body.replaceAll(a.email,'[redacted]').replaceAll(a.password,'[redacted]');
  await writeFile(join(evidence,tag+'-terminal.txt'),body).catch(()=>{});
 }
 throw e;
}finally{for(const browser of browsers)await browser.close();await new Promise(ok=>server.close(ok));}
