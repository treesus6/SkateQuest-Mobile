// Exact checked-out service transpiled without editing it. Only platform imports are
// injected: a real supabase-js client and no-op diagnostic logger. No mocked REST.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import vm from 'node:vm';
const root=process.env.CHECKOUT;
const here=dirname(fileURLToPath(import.meta.url));
const api=new URL(process.env.API_URL||''), db=new URL(process.env.DB_URL||'');
assert.equal(api.origin,'http://127.0.0.1:54321');
assert.equal(api.pathname,'/');
assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'54322');
assert(['postgres:','postgresql:'].includes(db.protocol));
assert(process.env.ANON_KEY&&process.env.SERVICE_ROLE_KEY);
const require=createRequire(join(root,'package.json'));
const {createClient}=require('@supabase/supabase-js');
const ts=require('typescript');
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);
const requests=[];
const c=createClient(api.origin,process.env.ANON_KEY,{...opts,global:{fetch:async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url||input.href);
 assert.equal(url.origin,api.origin);
 const response=await fetch(input,init);
 if(url.pathname==='/rest/v1/changelogs') requests.push({select:url.searchParams.get('select'),status:response.status});
 return response;
}}});
const anon=createClient(api.origin,process.env.ANON_KEY,opts);
const ok=r=>{assert.ifError(r.error);return r.data;};
const psql=sql=>execFileSync('psql',[db.href,'-X','--set=ON_ERROR_STOP=1','--single-transaction'],{input:sql,stdio:['pipe','pipe','pipe']});
function load(path,deps={}) {
 const src=readFileSync(join(root,path),'utf8');
 console.log(path+' SHA256 '+createHash('sha256').update(src).digest('hex'));
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod={exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+js+'\n})',{filename:path})(name=>{assert(Object.hasOwn(deps,name),'unexpected import '+name);return deps[name];},mod,mod.exports);
 return mod.exports;
}
const errors=load('lib/serviceError.ts');
const service=client=>load('lib/changelogService.ts',{'./supabase':{supabase:client},'./logger':{Logger:{error(){}}},'./serviceError':errors}).changelogService;
const s=service(c), anonymous=service(anon);
const email=randomUUID()+'@example.com',password='Synthetic!'+randomUUID();
const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}));
assert.equal(ok(await c.auth.signInWithPassword({email,password})).user.id,user.id);
const pause=()=>new Promise(r=>setTimeout(r,1000));
async function awaitProjection(fields){
 for(let i=0;i<30;i++){const r=await c.from('changelogs').select(fields).limit(1);if(!r.error)return;await pause();}
 throw new Error('Local schema cache did not expose expected projection');
}
await assert.rejects(()=>s.getMostRecentChangelogs(),e=>e.code==='GET_CHANGELOGS_FAILED'&&e.cause?.code==='PGRST205');
psql(readFileSync(join(here,'canonical.sql'),'utf8'));
await awaitProjection('id,version');
assert.deepEqual(await s.getMostRecentChangelogs(),[]);
const canonical=[{version:'QA-1',title:'First',body:'First body',published_at:'2026-12-27T00:00:00Z'},{version:'QA-2',title:'Second',body:'Second body',published_at:'2026-12-28T00:00:00Z'},{version:'QA-null',title:null,body:null,published_at:null}];
ok(await admin.from('changelogs').insert(canonical));
requests.length=0;
let rows=await s.getMostRecentChangelogs(20);
assert.deepEqual(rows.map(x=>x.version),['QA-2','QA-1','QA-null']);
assert.deepEqual(requests.map(x=>x.status),[400,200]);assert(requests[0].select.includes('release_notes'));assert(!requests[1].select.includes('release_notes'));
assert.equal((await s.getLatestChangelog()).version,'QA-2');
assert.equal((await s.getChangelogByVersion('QA-1')).body,'First body');
assert.equal(await s.getChangelogByVersion('missing'),null);
assert.deepEqual((await s.getChangelogsSinceVersion('QA-1')).map(x=>x.version),['QA-2']);
await assert.rejects(()=>s.getChangelogsSinceVersion('QA-null'),{code:'GET_SINCE_VERSION_FAILED'});
assert.deepEqual(await anonymous.getMostRecentChangelogs(),[]);
assert.equal((await c.from('changelogs').insert({version:'forbidden'})).error?.code,'42501');
console.log('PASS canonical Auth + exact fallback, ordering, missing/null version, anonymous read and write denial');
const migration=readFileSync(join(root,'supabase/migrations/20261230090000_repair_changelogs_and_charity_stats.sql'),'utf8');
const boundary='-- Single-row aggregate';
assert.equal(migration.split(boundary).length,2);
const changelogSql=migration.split(boundary)[0];
assert(changelogSql.includes('alter table public.changelogs')&&changelogSql.includes('update public.changelogs'));
psql(changelogSql+"\nnotify pgrst,'reload schema';");
await awaitProjection('id,release_notes');
// Postgres SELECT can see new columns before PostgREST's write schema cache
// reload finishes. Retry only the specific cache-miss response, with a bound.
let written;
for(let i=0;i<30;i++){
 written=await admin.from('changelogs').update({release_notes:'Extra details',features:['Feature'],bug_fixes:['Fix'],known_issues:['Known'],is_critical:true}).eq('version','QA-2').select('id').single();
 if(written.error?.code!=='PGRST204')break;
 await pause();
}
assert(ok(written).id);
requests.length=0;
rows=await s.getMostRecentChangelogs(20);
assert.deepEqual(rows.map(x=>x.version),['QA-2','QA-1','QA-null']);
assert.deepEqual(requests.map(x=>x.status),[200]);
assert.equal(rows[0].description,'Second body');
assert.equal(rows[0].release_notes,'Extra details');
assert.deepEqual(rows[0].features,['Feature']);assert.deepEqual(rows[0].bug_fixes,['Fix']);assert.deepEqual(rows[0].known_issues,['Known']);assert.equal(rows[0].is_critical,true);
assert.equal(rows[2].published_at,null);
assert.equal((await s.getLatestChangelog()).release_notes,'Extra details');
assert.equal((await s.getChangelogByVersion('QA-2')).is_critical,true);
assert.deepEqual((await s.getChangelogsSinceVersion('QA-1')).map(x=>x.version),['QA-2']);
assert.deepEqual((await s.getCriticalUpdates()).map(x=>x.version),['QA-2']);
assert.deepEqual(await anonymous.getMostRecentChangelogs(),[]);
await assert.rejects(()=>s.createChangelog('forbidden','Forbidden','2026-12-28'),e=>e.code==='CREATE_CHANGELOG_FAILED'&&e.cause?.code==='42501');
await assert.rejects(()=>s.updateChangelog('QA-2',{title:'Forbidden'}),{code:'UPDATE_CHANGELOG_FAILED'});
assert.equal((await s.getChangelogByVersion('QA-2')).title,'Second');
assert.equal(ok(await c.auth.signInWithPassword({email,password})).user.id,user.id);
assert.equal((await s.getChangelogByVersion('QA-2')).release_notes,'Extra details');
console.log('PASS expanded schema exact service, old-client fields, rich sections, critical-read, RLS write denial, fresh login');
