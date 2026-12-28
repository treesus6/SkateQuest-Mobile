import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const api=new URL(process.env.API_URL||'');
assert.equal(api.origin,'http://127.0.0.1:54321');
assert.equal(api.pathname,'/');
const { createClient }=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const must=(r)=>{assert.ifError(r.error);return r.data;};
const fixture=process.env.FIXTURE_STATE;assert(fixture.startsWith('/tmp/skq-proof-android-local-'));
const stage=process.argv[2];
const evidence=process.env.EVIDENCE_DIR;
async function make(email,password,username){
 const u=must(await admin.auth.admin.createUser({email,password,email_confirm:true})).user;
 must(await admin.from('profiles').insert({id:u.id,username,display_name:username}));return u.id;
}
async function notification(user,title,read){
 return must(await admin.from('notifications').insert({user_id:user,type:'system',title,body:'Synthetic notification QA',read}).select('id').single()).id;
}
if(stage==='seed'){
 const suffix=randomUUID().replaceAll('-','').slice(0,16),password='SqProofQA42'+suffix,email='sqproof'+suffix+'@example.invalid';
 const skater=await make(email,password,'sq_native_qa'),other=await make('sqother'+suffix+'@example.invalid',password,'sq_native_other');
 const first=await notification(skater,'Native QA first',null),foreign=await notification(other,'Native QA private other',false);
 await writeFile(fixture,JSON.stringify({email,password,skater,other,first,foreign}),{mode:0o600,flag:'wx'});
 console.log('Seeded two synthetic users and notifications; no read or delete mutations.');
}else{
 const data=JSON.parse(await readFile(fixture,'utf8'));
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 const session=must(await c.auth.signInWithPassword({email:data.email,password:data.password}));
 assert.equal(session.user.id,data.skater);
 const rows=must(await c.from('notifications').select('id,read,title,user_id'));
 assert.ok(rows.every(r=>r.user_id===data.skater));
 const other=must(await admin.from('notifications').select('read').eq('id',data.foreign).single());
 assert.equal(other.read,false);
 if(stage==='before')assert.deepEqual(rows.map(r=>[r.id,r.read]),[[data.first,null]]);
 else if(['after-read','denied-delete'].includes(stage))assert.deepEqual(rows.map(r=>[r.id,r.read]),[[data.first,true]]);
 else if(stage==='after-delete')assert.deepEqual(rows,[]);
 else if(stage==='seed-more'){
  assert.deepEqual(rows,[]);
  data.second=await notification(data.skater,'Native QA second',false);
  data.third=await notification(data.skater,'Native QA third',null);
  await writeFile(fixture,JSON.stringify(data),{mode:0o600});
 }else if(stage==='before-all')assert.deepEqual(rows.map(r=>[r.id,r.read]).sort(),[[data.second,false],[data.third,null]].sort());
 else if(['after-all','restart-all'].includes(stage))assert.deepEqual(rows.map(r=>[r.id,r.read]).sort(),[[data.second,true],[data.third,true]].sort());
 else throw Error('Unknown stage');
 if(stage!=='seed-more')await writeFile(join(evidence,stage+'.json'),JSON.stringify({stage,rows,otherUserStillUnread:other.read===false},null,2));
 console.log('PASS fresh real Auth readback '+stage+' (other user unchanged)');
}
