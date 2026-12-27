// Real local Supabase Auth + PostgREST using the exact service source under test.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const u = new URL(process.env.API_URL || '');
assert(['127.0.0.1','localhost','[::1]'].includes(u.hostname) && ['http:','https:'].includes(u.protocol) && !u.username && !u.password && u.pathname === '/', 'Only disposable loopback API allowed');
assert(process.env.ANON_KEY && process.env.SERVICE_ROLE_KEY, 'Local keys required');
const root = process.env.CHECKOUT || process.cwd();
const require = createRequire(join(root,'package.json'));
const {createClient} = require('@supabase/supabase-js');
const ts = require('typescript');
const options = {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const client = (key=process.env.ANON_KEY) => createClient(u.origin,key,options);
const admin = client(process.env.SERVICE_ROLE_KEY);
const must = (label,res) => {assert.equal(res.error,null,label+': '+(res.error?.message||''));return res.data;};
const password='Synthetic-'+randomUUID()+'!8';
async function signup(label) {
  const email='qa-notification-'+label+'-'+randomUUID()+'@example.invalid';
  const {user}=must('create fixture',await admin.auth.admin.createUser({email,password,email_confirm:true}));
  must('synthetic profile',await admin.from('profiles').insert({id:user.id}));
  return {id:user.id,email};
}
async function signIn(user) {
  const c=client();
  const auth=must('sign-in',await c.auth.signInWithPassword({email:user.email,password}));
  assert.equal(auth.user.id,user.id);
  assert.equal(must('get user',await c.auth.getUser()).user.id,user.id);
  return c;
}
const source=await readFile(join(root,'lib/notificationsService.ts'),'utf8');
const errorSource=await readFile(join(root,'lib/serviceError.ts'),'utf8');
function load(source, imports={}) {
  const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const mod={exports:{}};
  new Function('require','module','exports',out)(name=>{
    assert(Object.hasOwn(imports,name),'Unhandled import: '+name);
    return imports[name];
  },mod,mod.exports);
  return mod.exports;
}
const errors=load(errorSource);
const service=c=>load(source,{'./supabase':{supabase:c},'./logger':{Logger:{error:()=>{},info:()=>{}}},'./serviceError':errors}).notificationsService;
const [a,b]=[await signup('a'),await signup('b')];
const ids=Array.from({length:5},()=>randomUUID());
const rows=[[ids[0],a.id,false],[ids[1],a.id,null],[ids[2],a.id,true],[ids[3],b.id,false],[ids[4],b.id,null]].map(([id,user_id,read])=>({id,user_id,read,type:'system',title:'Synthetic notice',body:'Synthetic body'}));
must('seed rows',await admin.from('notifications').insert(rows));
const ac=await signIn(a), bc=await signIn(b), as=service(ac), bs=service(bc);
const map=items=>Object.fromEntries(items.map(row=>[row.id,row.read]));
assert.deepEqual(map(await as.getNotifications(a.id)),{[ids[0]]:false,[ids[1]]:null,[ids[2]]:true});
assert.deepEqual(await as.getNotifications(b.id),[]);
assert.equal(await as.getUnreadCount(a.id),2);
assert.equal(await as.getUnreadCount(b.id),0);
assert.equal(await bs.getUnreadCount(b.id),2);
await assert.rejects(()=>as.markAsRead(ids[3]), e=>e.code==='NOTIFICATIONS_MARK_READ_FAILED');
await as.markAllAsRead(b.id); // RLS hides all target rows, must not modify them.
assert.equal(await bs.getUnreadCount(b.id),2);
await as.markAsRead(ids[0]);
assert.equal(await as.getUnreadCount(a.id),1);
assert.deepEqual(map(await as.getNotifications(a.id)),{[ids[0]]:true,[ids[1]]:null,[ids[2]]:true});
await as.markAllAsRead(a.id);
assert.equal(await as.getUnreadCount(a.id),0);
must('sign out account a',await ac.auth.signOut());
const fresh=service(await signIn(a));
assert.deepEqual(map(await fresh.getNotifications(a.id)),{[ids[0]]:true,[ids[1]]:true,[ids[2]]:true});
assert.equal(await fresh.getUnreadCount(a.id),0);
const second=service(await signIn(b));
assert.deepEqual(map(await second.getNotifications(b.id)),{[ids[3]]:false,[ids[4]]:null});
assert.equal(await second.getUnreadCount(b.id),2);
const anonymous=service(client());
assert.deepEqual(await anonymous.getNotifications(a.id),[]);
await assert.rejects(()=>anonymous.markAsRead(ids[0]),e=>e.code==='NOTIFICATIONS_MARK_READ_FAILED');
console.log('PASS: exact notificationsService via actual Supabase Auth + PostgREST, nullable unread count, one/all read persistence after sign-out/fresh login, cross-account and anonymous RLS denial; other account unchanged.');

if (process.env.VERIFY_DELETE_PROPOSAL === '1') {
  await assert.rejects(()=>fresh.deleteNotification(ids[3],a.id), e=>e.code==='NOTIFICATIONS_DELETE_FAILED');
  await assert.rejects(()=>fresh.deleteNotification(ids[3],b.id), e=>e.code==='NOTIFICATIONS_DELETE_FAILED');
  await assert.rejects(()=>anonymous.deleteNotification(ids[0],a.id), e=>e.code==='NOTIFICATIONS_DELETE_FAILED');
  await fresh.deleteNotification(ids[0],a.id);
  await assert.rejects(()=>fresh.deleteNotification(ids[0],a.id), e=>e.code==='NOTIFICATIONS_DELETE_FAILED');
  const reauth=service(await signIn(a));
  assert.deepEqual(map(await reauth.getNotifications(a.id)),{[ids[1]]:true,[ids[2]]:true});
  assert.deepEqual(map(await second.getNotifications(b.id)),{[ids[3]]:false,[ids[4]]:null});
  console.log('PASS: exact client Delete path with proposed authenticated-only grant in disposable stack, persisted after fresh login; missing rows, other owner and anonymous denied; other user unchanged.');
}
