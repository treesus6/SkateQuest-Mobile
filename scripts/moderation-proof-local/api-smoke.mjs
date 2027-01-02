// Actual local Supabase Auth and PostgREST. Synthetic accounts only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const {API_URL,DB_URL,ANON_KEY,SERVICE_ROLE_KEY}=process.env;
assert.equal(new URL(API_URL).origin,'http://127.0.0.1:54321');
assert.equal(new URL(DB_URL).hostname,'127.0.0.1');
assert.equal(new URL(DB_URL).port,'54322');
const client=(key=ANON_KEY)=>createClient(API_URL,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const service=client(SERVICE_ROLE_KEY);
const ok=({data,error})=>{assert.ifError(error);return data;};
const deny=async (promise,label,code='42501')=>{
 const {error}=await promise;assert.equal(error?.code,code,label);console.log('PASS denied:',label);
};
async function login(account){
 const c=client();ok(await c.auth.signInWithPassword({email:account.email,password:account.password}));return c;
}
async function account(role='user',claimed='user'){
 const email=randomUUID()+'@example.test',password=randomUUID()+'Aa1!';
 const {user}=ok(await service.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role},user_metadata:{role:claimed}}));
 ok(await service.from('profiles').insert({id:user.id}));
 return {id:user.id,email,password};
}
const [a,b,m,f]=await Promise.all([account(),account(),account('admin'),account('user','admin')]);
const [reporter,subject,moderator,forged]=await Promise.all([login(a),login(b),login(m),login(f)]);
const report=(extra={})=>({reporter_id:a.id,reported_user_id:b.id,report_type:'spam',reason:'synthetic report',...extra});
const table=c=>c.from('user_reports');
const insert=(c,extra={})=>table(c).insert(report(extra)).select('id,status,moderator_id,moderator_notes,reviewed_at').single();
const rpc=(c,extra={})=>c.rpc('report_user',{p_reporter_id:a.id,p_reported_user_id:f.id,p_report_type:'abuse',p_reason:'synthetic RPC',p_context:null,p_context_id:null,...extra});
const historical=ok(await insert(reporter,{reporter_id:a.id,reported_user_id:b.id,status:'reviewed',moderator_id:m.id,moderator_notes:'synthetic historical note'}));
assert.equal(historical.status,'reviewed');assert.equal(historical.moderator_id,m.id);
console.log('PASS baseline reproduction: authenticated direct INSERT can bypass pending queue and select moderator fields');
execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',fileURLToPath(new URL('./insert-policy-proposal.sql',import.meta.url))],{stdio:'inherit'});
for(const status of ['reviewed','dismissed','resolved',null]) await deny(insert(reporter,{status}),'caller-selected status '+status);
for(const [field,value] of Object.entries({moderator_id:m.id,moderator_notes:'fake',reviewed_at:new Date().toISOString()})) await deny(insert(reporter,{[field]:value}),field);
await deny(insert(reporter,{reported_user_id:a.id}),'self report');
await deny(insert(reporter,{reporter_id:f.id}),'spoof reporter');
const direct=ok(await insert(reporter));assert.deepEqual(direct,{id:direct.id,status:'pending',moderator_id:null,moderator_notes:null,reviewed_at:null});
console.log('PASS legacy direct insert with defaults');
const id=ok(await rpc(reporter));assert.equal(ok(await rpc(reporter)),id);
assert.equal(ok(await table(reporter).select('status').eq('id',id).single()).status,'pending');
await deny(rpc(reporter,{p_reported_user_id:a.id}),'RPC self report','P0001');
await deny(rpc(reporter,{p_reporter_id:f.id}),'RPC spoof','P0001');
console.log('PASS authenticated six-argument RPC pending insert and dedupe');
assert.deepEqual(ok(await table(forged).update({status:'dismissed'}).eq('id',id).select('id')),[]);
assert.deepEqual(ok(await table(forged).select('id').eq('id',historical.id)),[]);
assert.deepEqual(ok(await table(reporter).update({status:'dismissed'}).eq('id',id).select('id')),[]);
console.log('PASS ordinary reporter and forged user_metadata admin cannot moderate');
const anonymous=client();await deny(insert(anonymous),'anonymous direct insert');
const deniedRpc=await rpc(anonymous);assert.ok(deniedRpc.error);console.log('PASS denied: anonymous RPC ('+deniedRpc.error.code+')');
assert.deepEqual(ok(await table(anonymous).select('id')),[]);
const pending=ok(await table(moderator).select('id').eq('status','pending'));assert.ok(pending.some(row=>row.id===id));
const reviewed=ok(await table(moderator).update({status:'reviewed',moderator_id:m.id,reviewed_at:new Date().toISOString()}).eq('id',id).eq('status','pending').select('id,status,moderator_id').single());
assert.deepEqual(reviewed,{id,status:'reviewed',moderator_id:m.id});
ok(await reporter.auth.signOut());const fresh=await login(a);
assert.equal(ok(await table(fresh).select('status').eq('id',id).single()).status,'reviewed');
assert.deepEqual(ok(await table(moderator).select('status,moderator_notes').eq('id',historical.id).single()),{status:'reviewed',moderator_notes:'synthetic historical note'});
console.log('PASS admin pending queue, review persisted after fresh reporter login, historical row unchanged');
const disclosed=ok(await table(subject).select('reporter_id,moderator_notes').eq('id',historical.id).single());assert.equal(disclosed.reporter_id,a.id);assert.equal(disclosed.moderator_notes,'synthetic historical note');
console.log('OBSERVED existing subject SELECT disclosure of synthetic reporter identity and moderator notes; unchanged by proposal, privacy decision still required');
// Separate privacy alternative: retain the subject's own outgoing report and
// preserve the existing client query shape, not the incoming-row visibility.
const subjectOwn=ok(await table(subject).insert({reporter_id:b.id,reported_user_id:f.id,report_type:'spam',reason:'synthetic own outgoing report'}).select('id,status').single());
assert.equal(subjectOwn.status,'pending');
const oldList=async(c,user)=>ok(await table(c).select('*').or(`reporter_id.eq.${user},reported_user_id.eq.${user}`).order('created_at',{ascending:false}));
assert((await oldList(subject,b.id)).some(row=>row.id===historical.id));
const adminBefore=ok(await table(moderator).select('*').eq('id',historical.id).single());
execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',fileURLToPath(new URL('./subject-read-policy-proposal.sql',import.meta.url))],{stdio:'inherit'});
const freshSubject=await login(b);
assert.deepEqual(ok(await table(freshSubject).select('reporter_id,reason,moderator_notes').eq('id',historical.id)),[]);
assert.deepEqual((await oldList(freshSubject,b.id)).map(row=>row.id),[subjectOwn.id]);
assert.deepEqual(ok(await table(forged).select('id').eq('id',historical.id)),[]);
assert.deepEqual(ok(await table(forged).select('id').eq('id',id)),[]);
assert.deepEqual(ok(await table(anonymous).select('id').eq('id',historical.id)),[]);
const oldReporterRows=await oldList(await login(a),a.id);
assert(oldReporterRows.some(row=>row.id===historical.id));
assert(oldReporterRows.some(row=>row.id===id&&row.status==='reviewed'));
assert.deepEqual(ok(await table(moderator).select('*').eq('id',historical.id).single()),adminBefore);
const stillPending=ok(await table(moderator).select('id').eq('status','pending'));assert(stillPending.some(row=>row.id===subjectOwn.id));
const newReview=ok(await table(moderator).update({status:'reviewed',moderator_id:m.id,reviewed_at:new Date().toISOString()}).eq('id',subjectOwn.id).eq('status','pending').select('id,status').single());
assert.deepEqual(newReview,{id:subjectOwn.id,status:'reviewed'});
assert.equal(ok(await table(await login(b)).select('status').eq('id',subjectOwn.id).single()).status,'reviewed');
// RPC still deduplicates a valid pending report under the narrower SELECT.
const newId=ok(await rpc(fresh,{p_reported_user_id:m.id}));
// The original reporter client was signed out above. Retry from a separately
// authenticated client, and explicitly assert the identity before deduping.
const retryReporter=await login(a);
assert.equal(ok(await retryReporter.auth.getUser()).user.id,a.id);
assert.equal(ok(await rpc(retryReporter,{p_reported_user_id:m.id})),newId);
console.log('PASS authenticated RPC dedupe after privacy policy change');
console.log('PASS review-only subject privacy alternative: incoming confidential rows denied, own outgoing legacy list and moderator review preserved, history unchanged, anonymous/forged denied; incoming report visibility intentionally changes and requires approval');
console.log('PASS actual disposable Supabase Auth/PostgREST moderation policy proof');

// SkateTV: real Auth/PostgREST reproduction of the existing report RPC's
// subject-wide dedupe and proposed narrowly scoped per-clip repair.
const clipA=randomUUID(), clipB=randomUUID(), clipC=randomUUID();
ok(await service.from('skatetv_clips').insert([
 {id:clipA,user_id:b.id,video_url:'https://example.invalid/a.mp4'},{id:clipB,user_id:b.id,video_url:'https://example.invalid/b.mp4'},{id:clipC,user_id:f.id,video_url:'https://example.invalid/c.mp4'}
]));
const clipReport=(c,clip,owner=b.id,extra={})=>rpc(c,{
 p_reported_user_id:owner,p_context:'skatetv_clip',p_context_id:clip,...extra
});
const actor=await login(a);
const baselineA=ok(await clipReport(actor,clipA));
const baselineB=ok(await clipReport(actor,clipB));
assert.equal(baselineA,baselineB,'live-equivalent subject-wide dedupe hides the second clip report');
const baselineRow=ok(await table(actor).select('context,context_id').eq('id',baselineA).single());
assert.notEqual(baselineRow.context_id,clipB);
console.log('PASS baseline reproduction: subject-wide RPC dedupe loses a distinct clip context');
execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',fileURLToPath(new URL('./skatetv-report-proposal.sql',import.meta.url))],{stdio:'inherit'});
// Two simultaneous real authenticated requests on separate client sessions.
const actor2=await login(a);
const [clipAId,retryA]=await Promise.all([clipReport(actor,clipA),clipReport(actor2,clipA)].map(async p=>ok(await p)));
assert.equal(clipAId,retryA);
const clipBId=ok(await clipReport(actor,clipB));
assert.notEqual(clipAId,clipBId);
for(const [id,clip] of [[clipAId,clipA],[clipBId,clipB]]) {
 const row=ok(await table(actor).select('id,reporter_id,reported_user_id,context,context_id,status').eq('id',id).single());
 assert.deepEqual(row,{id,reporter_id:a.id,reported_user_id:b.id,context:'skatetv_clip',context_id:clip,status:'pending'});
 assert.deepEqual(ok(await table(freshSubject).select('id,reporter_id').eq('id',id)),[]);
}
assert.equal(ok(await table(actor).select('id').eq('context','skatetv_clip').eq('context_id',clipA)).length,1);
await deny(clipReport(actor,clipC),'clip belongs to another user','P0001');
await deny(clipReport(actor,randomUUID()),'nonexistent clip','P0001');
await deny(clipReport(actor,'not-a-uuid'),'malformed clip id','P0001');
await deny(clipReport(actor,null),'missing clip id','P0001');
await deny(clipReport(actor,clipA,b.id,{p_reporter_id:f.id}),'spoof clip reporter','P0001');
await deny(insert(actor,{context:'skatetv_clip',context_id:clipC}),'wrong owner through direct INSERT');
await deny(insert(actor,{context:'skatetv_clip',context_id:null}),'missing clip through direct INSERT');
await deny(insert(actor,{context:'skatetv_clip',context_id:'not-a-uuid'}),'malformed clip through direct INSERT');
const validDirectClip=ok(await insert(actor,{reported_user_id:f.id,context:'skatetv_clip',context_id:clipC}));
assert.equal(validDirectClip.status,'pending');
const directRead=ok(await table(actor).select('reported_user_id,context,context_id').eq('id',validDirectClip.id).single());
assert.deepEqual(directRead,{reported_user_id:f.id,context:'skatetv_clip',context_id:clipC});
const anonClip=await clipReport(anonymous,clipA);assert.ok(anonClip.error);
assert.deepEqual(ok(await table(forged).update({status:'dismissed'}).eq('id',clipBId).select('id')),[]);
const adminClip=ok(await table(moderator).select('context_id,reported_user_id,status').eq('id',clipBId).single());
assert.deepEqual(adminClip,{context_id:clipB,reported_user_id:b.id,status:'pending'});
const reviewClip=ok(await table(moderator).update({status:'reviewed',moderator_id:m.id,reviewed_at:new Date().toISOString()}).eq('id',clipBId).eq('status','pending').select('id,status').single());
assert.deepEqual(reviewClip,{id:clipBId,status:'reviewed'});
const freshActor=await login(a);
assert.equal(ok(await table(freshActor).select('status').eq('id',clipBId).single()).status,'reviewed');
assert.equal(ok(await rpc(freshActor,{p_reported_user_id:m.id})),newId);
const legacySameOwner=ok(await rpc(freshActor,{p_reported_user_id:b.id}));
assert.notEqual(legacySameOwner,clipAId);
assert.equal(ok(await table(freshActor).select('context').eq('id',legacySameOwner).single()).context,null);
console.log('PASS clip owner/context, distinct clip reports, concurrent RPC retry, spoof/missing/mismatched denial, confidential subject read, moderator review/fresh login and unchanged legacy report dedupe');
console.log('NOTE review marks the report, not removal of the clip; block/hide and removal remain separate gates.');

// Persistent block and reciprocal feed/engagement. Live-equivalent baseline
// functions and relevant columns are installed only in this disposable DB.
function applyLocal(name){
 execFileSync('psql',[DB_URL,'-X','--set=ON_ERROR_STOP=1','--single-transaction','-f',fileURLToPath(new URL(name,import.meta.url))],{stdio:'inherit'});
}
// Baseline installed with initial schema before REST readiness.
const ownClip=randomUUID(), curatedClip=randomUUID(), pendingClip=randomUUID();
ok(await service.from('skatetv_clips').insert([
 {id:ownClip,user_id:a.id,video_url:'https://example.invalid/own.mp4'},{id:curatedClip,user_id:null,video_url:'https://example.invalid/curated.mp4',featured:true},
 {id:pendingClip,user_id:b.id,video_url:'https://example.invalid/pending.mp4',milestone:'first_land_friday'}
]));
const blocks=c=>c.from('blocked_users');
const clips=c=>c.from('skatetv_clips');
const clipRead=async(c,id)=>ok(await clips(c).select('id').eq('id',id));
const like=(c,id)=>c.rpc('toggle_skatetv_like',{p_clip_id:id});
const view=(c,id)=>c.rpc('record_skatetv_view',{p_clip_id:id});
const judge=(c,id)=>c.rpc('judge_spotlight_clip',{p_clip_id:id,p_vote:'stomped'});
const blockOwner=await login(a), blockTarget=await login(b), stranger=await login(f);
// Ordinary real Auth/REST actor cannot insert preapproved peer-review fields.
const forgedClip=ok(await clips(blockOwner).insert({
 user_id:a.id, video_url:'https://example.invalid/guard.mp4',
 review_status:'approved',stomped_votes:100,bail_votes:99
}).select('id,review_status,stomped_votes,bail_votes').single());
assert.deepEqual(forgedClip,{id:forgedClip.id,review_status:'unreviewed',stomped_votes:0,bail_votes:0});
assert.deepEqual(ok(await clips(blockOwner).delete().eq('id',forgedClip.id).select('id')),[{id:forgedClip.id}]);
assert.deepEqual(ok(await clips(blockTarget).select('review_status,stomped_votes,bail_votes').eq('id',pendingClip).single()),{review_status:'pending',stomped_votes:0,bail_votes:0});
console.log('PASS actual live-equivalent insert review guards normalize forged approvals/votes and milestone enters pending');
const blockRow=ok(await blocks(blockOwner).insert({user_id:a.id,blocked_user_id:b.id}).select('id,user_id,blocked_user_id').single());
assert.deepEqual(blockRow,{id:blockRow.id,user_id:a.id,blocked_user_id:b.id});
const freshBlockOwner=await login(a);
assert.equal(ok(await blocks(freshBlockOwner).select('id').eq('id',blockRow.id).single()).id,blockRow.id);
assert.deepEqual(ok(await blocks(blockTarget).select('id').eq('id',blockRow.id)),[]);
assert.deepEqual(await clipRead(freshBlockOwner,clipA),[{id:clipA}]);
assert.deepEqual(await clipRead(blockTarget,ownClip),[{id:ownClip}]);
assert.deepEqual(ok(await like(freshBlockOwner,clipA)),{liked:true,likes:1});
assert.deepEqual(ok(await view(freshBlockOwner,clipA)),{views:1});
assert.equal(ok(await judge(freshBlockOwner,pendingClip)).status,'PENDING');
console.log('PASS baseline reproduction: persisted block does not hide either feed or prevent existing like/view/judge RPCs');

applyLocal('./skatetv-block-proposal.sql');
const ownerReload=await login(a), targetReload=await login(b);
assert.deepEqual(await clipRead(ownerReload,clipA),[]);
assert.deepEqual(await clipRead(ownerReload,clipB),[]);
assert.deepEqual(await clipRead(targetReload,ownClip),[]);
assert.deepEqual(await clipRead(ownerReload,ownClip),[{id:ownClip}]);
assert.deepEqual(await clipRead(targetReload,clipA),[{id:clipA}]);
assert.deepEqual(await clipRead(ownerReload,curatedClip),[{id:curatedClip}]);
assert.deepEqual(await clipRead(stranger,clipA),[{id:clipA}]);
assert.deepEqual(await clipRead(stranger,ownClip),[{id:ownClip}]);
assert.deepEqual(await clipRead(anonymous,clipA),[]);
for(const [c,id] of [[ownerReload,clipA],[targetReload,ownClip]]) {
 await deny(like(c,id),'blocked like RPC','P0001');
 await deny(view(c,id),'blocked view RPC','P0001');
}
await deny(judge(ownerReload,pendingClip),'blocked judge RPC','P0001');
await deny(judge(targetReload,ownClip),'reciprocal blocked judge RPC','P0001');
const hiddenReport=await clipReport(ownerReload,pendingClip);
assert.equal(hiddenReport.error?.code,'P0001');
await deny(insert(ownerReload,{context:'skatetv_clip',context_id:pendingClip}),'blocked clip direct report');
assert.equal(ok(await table(ownerReload).select('id').eq('id',clipAId).single()).id,clipAId);
assert.equal(ok(await table(moderator).select('id').eq('id',clipAId).single()).id,clipAId);
const baselineCounters=ok(await clips(service).select('likes,views').eq('id',clipA).single());
assert.deepEqual(baselineCounters,{likes:1,views:1});
assert.deepEqual(ok(await clips(service).select('stomped_votes,bail_votes,review_status').eq('id',pendingClip).single()),{stomped_votes:1,bail_votes:0,review_status:'pending'});
await deny(blocks(stranger).insert({user_id:a.id,blocked_user_id:f.id}),'spoof block owner');
assert.deepEqual(ok(await blocks(targetReload).delete().eq('id',blockRow.id).select('id')),[]);
assert.deepEqual(await clipRead(ownerReload,clipA),[]);
assert.deepEqual(ok(await like(stranger,clipA)),{liked:true,likes:2});
assert.deepEqual(ok(await view(stranger,clipA)),{views:2});
assert.deepEqual(ok(await view(stranger,clipA)),{views:2});
assert.equal(ok(await judge(stranger,pendingClip)).status,'PENDING');
assert.ok((await ownerReload.rpc('can_view_owner',{p_owner:b.id})).error,'private helper must not be a public RPC');
assert.deepEqual(ok(await blocks(ownerReload).delete().eq('id',blockRow.id).select('id')),[{id:blockRow.id}]);
assert.deepEqual(ok(await blocks(await login(a)).select('id').eq('id',blockRow.id)),[]);
const unblockedOwner=await login(a), unblockedTarget=await login(b);
assert.deepEqual(await clipRead(unblockedOwner,clipA),[{id:clipA}]);
assert.deepEqual(await clipRead(unblockedTarget,ownClip),[{id:ownClip}]);
assert.deepEqual(ok(await like(unblockedOwner,clipA)),{liked:false,likes:1});
assert.deepEqual(ok(await view(unblockedOwner,clipA)),{views:2});
const pendingReportId=ok(await clipReport(unblockedOwner,pendingClip));
assert.ok(pendingReportId);
console.log('PASS persisted block/unblock, reciprocal feed and like/view/judge denial, unchanged counters, own/curated/unrelated feed, existing report privacy, unrelated engagement/idempotency and fresh-login restore');
console.log('NOTE proposal only: public video URLs remain public; no claim of global block, moderation removal, device UI, or production rollout.');

// Safety moderation is distinct from peer judging and report workflow status.
assert.deepEqual(await clipRead(unblockedOwner,clipB),[{id:clipB}]);
assert.equal(ok(await table(moderator).select('status').eq('id',clipBId).single()).status,'reviewed');
console.log('PASS baseline: reviewing a report does not hide the reported clip');
applyLocal('./skatetv-hide-proposal.sql');
const getHidden=(c,id)=>c.rpc('get_skatetv_clip_moderation',{p_report_id:id});
const setHidden=(c,id,hidden)=>c.rpc('set_skatetv_clip_hidden',{p_report_id:id,p_hidden:hidden});
// Wait only for the newly registered RPC schema cache; do not retry failed tests.
let ready;
for(let i=0;i<30;i++){
 ready=await getHidden(moderator,pendingReportId);
 if(ready.error?.code!=='PGRST202')break;
 await new Promise(resolve=>setTimeout(resolve,500));
}
assert.deepEqual(ok(ready),{clip_id:pendingClip,hidden:false});
await deny(getHidden(unblockedOwner,pendingReportId),'reporter cannot read moderation state');
await deny(setHidden(unblockedOwner,pendingReportId,true),'reporter cannot hide');
await deny(setHidden(unblockedTarget,pendingReportId,true),'clip owner cannot hide through moderator RPC');
await deny(setHidden(forged,pendingReportId,true),'forged user_metadata admin cannot hide');
assert.ok((await setHidden(anonymous,pendingReportId,true)).error);
await deny(setHidden(moderator,randomUUID(),true),'missing report','P0001');
await deny(setHidden(moderator,legacySameOwner,true),'legacy non-clip report','P0001');
await deny(setHidden(moderator,pendingReportId,null),'missing intended state','P0001');
const pendingBefore=ok(await clips(service).select('review_status,stomped_votes,bail_votes,likes,views').eq('id',pendingClip).single());
assert.equal(pendingBefore.review_status,'pending');
const adminReload=await login(m);
const results=await Promise.all([setHidden(moderator,pendingReportId,true),setHidden(adminReload,pendingReportId,true)]);
for(const res of results)assert.deepEqual(ok(res),{clip_id:pendingClip,hidden:true});
assert.deepEqual(ok(await getHidden(await login(m),pendingReportId)),{clip_id:pendingClip,hidden:true});
const audit=()=>execFileSync('psql',[DB_URL,'-X','-At','--set=ON_ERROR_STOP=1','-c',"select hidden::text || ':' || report_id || ':' || actor_id || ':' || changed_at from skatetv_private.clip_moderation where clip_id='"+pendingClip+"'"],{encoding:'utf8'}).trim();
const hiddenAudit=audit();
assert.ok(hiddenAudit.startsWith('true:'+pendingReportId+':'+m.id+':'));
assert.deepEqual(ok(await setHidden(adminReload,pendingReportId,true)),{clip_id:pendingClip,hidden:true});
assert.equal(audit(),hiddenAudit,'retry must not rewrite audit state');
const freshViewer=await login(a),freshUploader=await login(b),freshAdmin=await login(m);
for(const c of [freshViewer,stranger,freshAdmin]){
 assert.deepEqual(await clipRead(c,pendingClip),[]);
 await deny(like(c,pendingClip),'hidden clip like','P0001');
 await deny(view(c,pendingClip),'hidden clip view','P0001');
 await deny(judge(c,pendingClip),'hidden clip judge','P0001');
}
assert.deepEqual(await clipRead(freshUploader,pendingClip),[{id:pendingClip}]);
await deny(like(freshUploader,pendingClip),'hidden owner engagement','P0001');
await deny(view(freshUploader,pendingClip),'hidden owner view counter','P0001');
assert.deepEqual(await clipRead(freshViewer,clipA),[{id:clipA}]);
assert.deepEqual(await clipRead(freshViewer,curatedClip),[{id:curatedClip}]);
assert.deepEqual(ok(await clips(service).select('review_status,stomped_votes,bail_votes,likes,views').eq('id',pendingClip).single()),pendingBefore);
assert.equal(ok(await table(freshViewer).select('status').eq('id',pendingReportId).single()).status,'pending');
assert.deepEqual(ok(await table(freshUploader).select('id').eq('id',pendingReportId)),[]);
assert.ok((await freshViewer.schema('skatetv_private').from('clip_moderation').select('*')).error);
assert.deepEqual(ok(await setHidden(freshAdmin,pendingReportId,false)),{clip_id:pendingClip,hidden:false});
assert.deepEqual(ok(await getHidden(await login(m),pendingReportId)),{clip_id:pendingClip,hidden:false});
assert.ok(audit().startsWith('false:'+pendingReportId+':'+m.id+':'));
assert.deepEqual(await clipRead(await login(a),pendingClip),[{id:pendingClip}]);
assert.equal(ok(await judge(freshAdmin,pendingClip)).status,'APPROVED');
assert.deepEqual(ok(await setHidden(freshAdmin,clipBId,true)),{clip_id:clipB,hidden:true});
assert.deepEqual(await clipRead(freshViewer,clipB),[]);
assert.deepEqual(ok(await clips(freshAdmin).delete().eq('id',clipB).select('id')),[]);
assert.deepEqual(ok(await clips(freshUploader).delete().eq('id',clipB).select('id')),[{id:clipB}]);
assert.equal(ok(await table(freshViewer).select('status').eq('id',clipBId).single()).status,'reviewed');
await deny(getHidden(freshAdmin,clipBId),'deleted clip retains report but cannot be moderated','P0001');
console.log('PASS trusted moderator hide/restore, unauthorized/forged/legacy report denial, concurrent retry and private action state, hidden feed/engagement denial, preserved peer adjudication and report status, owner deletion and fresh-login restore');
console.log('NOTE review-only hide is not deletion or revocation of public media URL. Owner keeps access; audit state lasts while clip exists; no UI or production changes.');
