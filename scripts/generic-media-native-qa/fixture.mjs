import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
assert.equal(process.env.API_URL,'http://127.0.0.1:54321');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,opts);
const must=(name,r)=>{assert.equal(r.error,null,name+': '+r.error?.message);return r.data;};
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
const stage=process.argv[2];
if(stage==='seed'){
 const state={owner:await account('QANativeOwner'),peer:await account('QANativePeer')};
 await writeFile(process.env.FIXTURE_STATE,JSON.stringify(state),{mode:0o600});
}else{
 const s=JSON.parse(await readFile(process.env.FIXTURE_STATE,'utf8'));
 assert(['owner','peer','empty-peer'].includes(stage));
 const c=await fresh(stage==='owner'?s.owner:s.peer);
 const owner=s.owner;
 const rows=must('persisted owner media',await c.from('media').select('id,user_id,url,type,file_size,caption').eq('user_id',owner.id));
 assert.equal(rows.length,1);const row=rows[0];
 assert.equal(row.caption,'QA Native Generic');assert.equal(row.type,'video');
 const bytes=await readFile(process.env.FIXTURE_VIDEO);assert.equal(row.file_size,bytes.length);
 const u=new URL(row.url);assert.equal(u.origin,'http://10.0.2.2:54321');assert(u.pathname.includes('/user_videos/'+owner.id+'/'));
 const res=await fetch(process.env.API_URL+u.pathname);assert(res.ok);assert.equal(res.headers.get('content-type')?.split(';')[0],'video/mp4');assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
 const feed=must('persisted owner feed',await c.from('activity_feed').select('user_id,activity_type,xp_earned').eq('media_id',row.id).single());
 assert.equal(feed.user_id,owner.id);assert.equal(feed.activity_type,'media_uploaded');assert.equal(feed.xp_earned,0);
 console.log('PASS native source bytes, MIME, exact media/nonreward feed via fresh',stage);
 if(stage==='empty-peer'){
  for(const table of ['media','activity_feed']) assert.equal(must('no peer '+table,await c.from(table).select('id').eq('user_id',s.peer.id)).length,0);
  assert.equal(must('no peer Storage objects',await c.storage.from('skatetv-clips').list('user_videos/'+s.peer.id)).length,0);
  console.log('PASS oversized peer left zero media, feed or Storage objects');
 }
}
