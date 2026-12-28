import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const api=new URL(process.env.API_URL||'');
assert.equal(api.origin,'http://127.0.0.1:54321');assert.equal(api.pathname,'/');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const ok=r=>{assert.ifError(r.error);return r.data;};
const file=process.env.FIXTURE_STATE;assert(file.startsWith('/tmp/skq-proof-android-local-'));
const stage=process.argv[2], evidence=process.env.EVIDENCE_DIR;
async function account(username,role='user'){
 const suffix=randomUUID().replaceAll('-','').slice(0,16),email='sq'+suffix+'@example.invalid',password='SqProofQA42'+suffix;
 const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role}}));
 ok(await admin.from('profiles').insert({id:user.id,username,display_name:username}));
 return {id:user.id,email,password,username};
}
async function login(a){
 const c=createClient(api.origin,process.env.ANON_KEY,opts);const session=ok(await c.auth.signInWithPassword({email:a.email,password:a.password}));assert.equal(session.user.id,a.id);return c;
}
if(stage==='seed'){
 const owner=await account('sq_native_owner'),peer=await account('sq_native_peer');
 owner.crew=randomUUID();owner.chat=randomUUID();
 ok(await admin.from('crews').insert({id:owner.crew,name:'Native QA Crew',description:'Synthetic crew',created_by:owner.id}));
 ok(await admin.from('conversations').insert({id:owner.chat,crew_id:owner.crew,type:'crew'}));
 ok(await admin.from('crew_members').insert({crew_id:owner.crew,user_id:owner.id}));
 await writeFile(file,JSON.stringify({owner,peer}),{mode:0o600,flag:'wx'});
 console.log('Seeded two synthetic Auth identities, one crew/owner and chat; no invites.');
}else{
 const state=JSON.parse(await readFile(file,'utf8')), {owner,peer}=state;
 const [a,b]=await Promise.all([login(owner),login(peer)]);
 const sort=rows=>rows.sort((x,y)=>x.user_id.localeCompare(y.user_id));
 const fields='user_id,role,profiles(username)';
 const members=sort(ok(await a.from('crew_members').select(fields).eq('crew_id',owner.crew)));
 const peerMembers=sort(ok(await b.from('crew_members').select(fields).eq('crew_id',owner.crew)));
 const crew=ok(await a.from('crews').select('id,member_count,created_by').eq('id',owner.crew).maybeSingle());
 const invites=ok(await a.from('crew_invites').select('id,inviter_id,invitee_id,status').eq('crew_id',owner.crew));
 const peerInvites=ok(await b.from('crew_invites').select('id,inviter_id,invitee_id,status').eq('crew_id',owner.crew));
 const chat=sort(ok(await admin.from('conversation_members').select('user_id').eq('conversation_id',owner.chat)));
 if(stage!=='diagnostic'){
   assert.deepEqual(members,peerMembers);assert.deepEqual(invites,peerInvites);
   if(stage==='solo-left'){
     assert.equal(crew,null);assert.deepEqual(members,[]);assert.deepEqual(chat,[]);assert.deepEqual(invites,[]);
   }else{
     assert.equal(crew.created_by,owner.id);
     const joined=['joined','relaunch','owner-guard'].includes(stage);
     assert.equal(crew.member_count,joined?2:1);
     assert.equal(members.length,crew.member_count);
     assert.deepEqual(members.find(m=>m.user_id===owner.id),{user_id:owner.id,role:'owner',profiles:{username:owner.username}});
     if(joined)assert.deepEqual(members.find(m=>m.user_id===peer.id),{user_id:peer.id,role:'member',profiles:{username:peer.username}});
     assert.deepEqual(chat.map(x=>x.user_id),members.map(x=>x.user_id));
     if(stage==='before')assert.deepEqual(invites,[]);
     else {assert.equal(invites.length,1);assert.equal(invites[0].inviter_id,owner.id);assert.equal(invites[0].invitee_id,peer.id);assert.equal(invites[0].status,stage==='invited'?'pending':'accepted');}
   }
 }
 await writeFile(join(evidence,stage+'.json'),JSON.stringify({stage,crew,members,peerMembers,invites,peerInvites,chat},null,2));
 console.log('PASS separate real Auth crew readback '+stage+' member count '+members.length);
}
