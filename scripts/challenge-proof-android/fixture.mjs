// Actual disposable Auth/PostgREST readback; not hosted data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const api=new URL(process.env.API_URL||''),db=new URL(process.env.DB_URL||'');
assert.equal(api.origin,'http://127.0.0.1:54321');assert.equal(api.pathname,'/');
assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'54322');
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const ok=r=>{assert.ifError(r.error);return r.data;};
const file=process.env.FIXTURE_STATE;assert(file.startsWith('/tmp/skq-proof-android-local-'));
const stage=process.argv[2],evidence=process.env.EVIDENCE_DIR;
const fields='id,version,title,body,published_at';
const structured=fields+',description,release_notes,features,bug_fixes,known_issues,release_date,is_critical,platform,created_at';
const list=c=>c.from('changelogs').select(fields).order('published_at',{ascending:false,nullsFirst:false});
if(stage==='seed'){
 const suffix=randomUUID().replaceAll('-','').slice(0,12),email='sq'+suffix+'@example.com',password='SqProofQA42'+suffix,username='sq_changelog_owner';
 const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{username}}));
 assert.equal(ok(await admin.from('profiles').select('username').eq('id',user.id).single()).username,username);
 await writeFile(file,JSON.stringify({owner:{id:user.id,email,password,username}}),{mode:0o600,flag:'wx'});
}else{
 const {owner}=JSON.parse(await readFile(file,'utf8'));
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 assert.equal(ok(await c.auth.signInWithPassword({email:owner.email,password:owner.password})).user.id,owner.id);
 if(stage==='before'){
  const missing=await list(c);assert.equal(missing.error?.code,'PGRST205');assert.equal(missing.data,null);
  console.log('PASS actual missing-table response PGRST205');
 }else{
  if(stage==='restore'){
   execFileSync('psql',[process.env.DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',join(dirname(fileURLToPath(import.meta.url)),'changelog-overlay.sql')]);
   let out;for(let i=0;i<30;i++){out=await list(c);if(!out.error)break;await new Promise(r=>setTimeout(r,1000))}
   assert.deepEqual(ok(out),[]);
  }
  if(stage==='publish'){
   ok(await admin.from('changelogs').insert([
    {version:'QA-2',title:'QA Winter Release',body:'QA real canonical release body',published_at:'2026-12-28T12:00:00Z'},
    {version:'QA-1',title:null,body:null,published_at:null}
   ]));
  }
  if(stage==='expand-schema'){
   const migration=await readFile(join(process.env.CHECKOUT,'supabase/migrations/20261230090000_repair_changelogs_and_charity_stats.sql'),'utf8');
   const parts=migration.split('-- Single-row aggregate');assert.equal(parts.length,2);
   assert(parts[0].includes('alter table public.changelogs')&&parts[0].includes('update public.changelogs'));
   execFileSync('psql',[db.href,'-X','--set=ON_ERROR_STOP=1','--single-transaction'],{input:parts[0]+"\nnotify pgrst,'reload schema';"});
   let written;
   for(let i=0;i<30;i++){
    written=await admin.from('changelogs').update({release_notes:'QA additional structured notes',features:['QA feature'],bug_fixes:['QA fix'],known_issues:['QA known issue'],is_critical:true}).eq('version','QA-2').select('id').single();
    if(written.error?.code!=='PGRST204')break;
    await new Promise(r=>setTimeout(r,1000));
   }
   assert(ok(written).id);
  }
  if(stage==='expand-schema'||stage==='structured-relaunch'){
   const full=ok(await c.from('changelogs').select(structured).order('published_at',{ascending:false,nullsFirst:false}));
   assert.deepEqual(full.map(r=>r.version),['QA-2','QA-1']);
   assert.equal(full[0].body,'QA real canonical release body');
   assert.equal(full[0].description,full[0].body);
   assert.equal(full[0].release_notes,'QA additional structured notes');
   assert.deepEqual(full[0].features,['QA feature']);
   assert.deepEqual(full[0].bug_fixes,['QA fix']);
   assert.deepEqual(full[0].known_issues,['QA known issue']);
   assert.equal(full[0].is_critical,true);assert.equal(full[1].published_at,null);
   const anonymous=createClient(api.origin,process.env.ANON_KEY,opts);
   assert.deepEqual(ok(await anonymous.from('changelogs').select(structured)),[]);
   assert.equal((await c.from('changelogs').insert({version:'forbidden'})).error?.code,'42501');
   await writeFile(join(evidence,stage+'-structured.json'),JSON.stringify(full,null,2));
   console.log('PASS actual authenticated expanded-schema readback '+stage);
  }
  const rows=ok(await list(c));
  const anon=createClient(api.origin,process.env.ANON_KEY,opts);
  assert.deepEqual(ok(await list(anon)),[]);
  if(stage==='restore')assert.deepEqual(rows,[]);
  if(stage==='publish'||stage==='relaunch'){
   assert.deepEqual(rows.map(r=>r.version),['QA-2','QA-1']);
   assert.equal(rows[0].body,'QA real canonical release body');assert.equal(rows[1].published_at,null);
   assert.equal(rows[1].title,null);assert.equal(rows[1].body,null);
   const old=await c.from('changelogs').select('id,release_date');assert.equal(old.error?.code,'42703');
  }
  await writeFile(join(evidence,stage+'.json'),JSON.stringify(rows,null,2));
  console.log('PASS actual authenticated changelog readback '+stage);
 }
}
