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
 const reporter=await account('sq_native_qa'),target=await account('sq_native_target'),moderator=await account('sq_native_mod','admin'),outsider=await account('sq_native_outsider');
 await writeFile(file,JSON.stringify({reporter,target,moderator,outsider}),{mode:0o600,flag:'wx'});
 console.log('Seeded only synthetic profiles and Auth identities. No reports or review mutations.');
}else{
 const state=JSON.parse(await readFile(file,'utf8'));
 const [reporter,mod,outsider]=await Promise.all([login(state.reporter),login(state.moderator),login(state.outsider)]);
 const fields='id,reporter_id,reported_user_id,report_type,reason,context,context_id,status,moderator_id,reviewed_at,moderator_notes';
 const rows=ok(await mod.from('user_reports').select(fields));
 assert.deepEqual(ok(await outsider.from('user_reports').select('id')),[]);
 const own=ok(await reporter.from('user_reports').select(fields));
 assert.deepEqual(own,rows);
 if(stage==='diagnostic'){
   await writeFile(join(evidence,'diagnostic.json'),JSON.stringify({stage,rows,unrelatedUserCanSeeReports:false},null,2));
   console.log('Diagnostic real Auth readback row count '+rows.length+' statuses '+rows.map(r=>r.status).join(','));
   process.exit(0);
 }
 if(stage==='before')assert.equal(rows.length,0);
 else{
   assert.equal(rows.length,1);const row=rows[0];
   assert.equal(row.reporter_id,state.reporter.id);assert.equal(row.reported_user_id,state.target.id);
   assert.equal(row.context,'profile');assert.equal(row.context_id,state.target.id);assert.equal(row.reason,'Synthetic moderation QA');
   assert.equal(row.report_type,'abuse');
   if(stage==='after-report'){assert.equal(row.status,'pending');assert.equal(row.moderator_id,null);assert.equal(row.reviewed_at,null);}
   else if(stage==='after-review'||stage==='after-restart'){assert.equal(row.status,'reviewed');assert.equal(row.moderator_id,state.moderator.id);assert.ok(row.reviewed_at);}
   else throw Error('Unknown stage');
   assert.equal(row.moderator_notes,null);
 }
 await writeFile(join(evidence,stage+'.json'),JSON.stringify({stage,rows,unrelatedUserCanSeeReports:false},null,2));
 console.log('PASS fresh Auth readback '+stage+' (ordinary unrelated user denied)');
}
