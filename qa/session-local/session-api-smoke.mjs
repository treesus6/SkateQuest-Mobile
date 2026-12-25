import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const url = new URL(process.env.API_URL || '');
assert.equal(url.protocol,'http:');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname),'Refusing non-local Supabase API');
assert.equal(url.port,'54321','Refusing unexpected fixture port');
const anon = process.env.ANON_KEY, service = process.env.SERVICE_ROLE_KEY;
assert.ok(anon && service && anon !== service,'Local Supabase keys required');
async function request(path, token, key, opts = {}) {
 const response = await fetch(new URL(path,url),{
  method:opts.method || 'GET',
  headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json', ...(opts.prefer?{Prefer:opts.prefer}:{})},
  ...(opts.body===undefined?{}:{body:JSON.stringify(opts.body)})
 });
 let data = null; const payload = await response.text();
 if (payload) { try { data = JSON.parse(payload); } catch { throw new Error('Local API returned non-JSON'); } }
 if (!response.ok && !opts.expectFailure) throw new Error('Local API '+path+' status '+response.status+': '+(data?.message || data?.msg || data?.error || 'unknown'));
 if (opts.expectFailure) assert.ok(!response.ok,'Expected API to deny operation '+path);
 return data;
}
const admin = (path,opts) => request(path,service,service,opts);
async function user(label) {
 const email = label+'-'+randomUUID()+'@fixture.invalid';
 const password = randomUUID()+'Aa9!';
 const created = await admin('/auth/v1/admin/users',{method:'POST',body:{email,password,email_confirm:true}});
 const id = created.id || created.user?.id;
 assert.ok(id,'Real local Auth user not returned');
 await admin('/rest/v1/profiles',{method:'POST',body:{id,username:label+'_'+randomUUID().slice(0,8)}});
 const signIn = async () => {
  const result = await request('/auth/v1/token?grant_type=password',anon,anon,{method:'POST',body:{email,password}});
  assert.equal(result.user.id,id); assert.ok(result.access_token);
  return result.access_token;
 };
 return {id,signIn,token:await signIn()};
}
const me=await user('sessionqa'), other=await user('sessionother');
const call = (name,body,token=me.token,expectFailure=false) => request('/rest/v1/rpc/'+name,token,anon,{method:'POST',body,expectFailure});
const get = (path,token=me.token) => request('/rest/v1/'+path,token,anon);
const begin=await call('start_skate_activity_session_with_timezone',{p_spot_id:null,p_spot_name:'Synthetic QA spot',p_timezone:'America/Los_Angeles'});
assert.equal(begin.resumed,false); assert.ok(begin.session_id);
assert.equal((await call('get_active_skate_activity_session',{})).session_id,begin.session_id);
assert.equal((await call('log_skate_session_trick',{p_session_id:begin.session_id})).trick_count,1);
assert.equal((await call('pause_skate_activity_session',{p_session_id:begin.session_id})).paused,true);
assert.equal((await call('resume_skate_activity_session',{p_session_id:begin.session_id})).resumed,true);
await call('finish_skate_activity_session',{p_session_id:begin.session_id,p_trick_count:0},other.token,true);
assert.equal((await get('skate_activity_sessions?select=id&status=eq.active',other.token)).length,0);
console.log('PASS real local Auth, new RPC, trick, pause/resume and cross-account denial');
const resumedToken=await me.signIn();
assert.equal((await call('get_active_skate_activity_session',{},resumedToken)).session_id,begin.session_id);
// Simulate a long skate by shifting the timestamp only in the throwaway staging database.
await admin('/rest/v1/skate_activity_sessions?id=eq.'+begin.session_id,{method:'PATCH',body:{started_at:new Date(Date.now()-14415*1000).toISOString(),paused_total_seconds:0,paused_at:new Date(Date.now()-10*1000).toISOString()}});
const finish=await call('finish_skate_activity_session',{p_session_id:begin.session_id,p_trick_count:0},resumedToken);
assert.equal(finish.duration_minutes,240); assert.equal(finish.xp_awarded,120); assert.equal(finish.trick_count,1);
assert.deepEqual(finish.new_achievements.map(x=>x.name).sort(),['First Session','Marathon Skater','Rookie']);
const history=await get('skate_activity_sessions?select=id,status,duration_minutes,active_seconds,trick_count,started_timezone,paused_at&id=eq.'+begin.session_id,resumedToken);
assert.equal(history.length,1); assert.equal(history[0].status,'completed'); assert.equal(history[0].duration_minutes,240); assert.equal(history[0].started_timezone,'America/Los_Angeles'); assert.equal(history[0].paused_at,null);
const sameAccount=await me.signIn();
const awards=await get('user_achievements?select=achievement:achievements(name)&user_id=eq.'+me.id,sameAccount);
assert.deepEqual(awards.map(x=>x.achievement.name).sort(),['First Session','Marathon Skater','Rookie']);
const profile=(await get('profiles?select=xp,total_sessions,total_hours_skated&id=eq.'+me.id,sameAccount))[0];
assert.equal(profile.xp,420); assert.equal(profile.total_sessions,1); assert.ok(Number(profile.total_hours_skated)>=4 && Number(profile.total_hours_skated)<4.02);
assert.equal((await call('finish_skate_activity_session',{p_session_id:begin.session_id,p_trick_count:0},sameAccount)).already_completed,true);
assert.equal((await get('profiles?select=xp&id=eq.'+me.id,sameAccount))[0].xp,420);
await call('check_and_unlock_achievements',{p_user_id:other.id},sameAccount,true);
const badge=(await get('achievements?select=id&name=eq.Regular',sameAccount))[0];
await request('/rest/v1/user_achievements',sameAccount,anon,{method:'POST',body:{user_id:me.id,achievement_id:badge.id},expectFailure:true});
const old=await call('start_skate_activity_session',{p_spot_id:null,p_spot_name:'Synthetic legacy spot'},other.token);
assert.ok(old.session_id);
console.log('PASS API history, same-account re-login read-back, 4-hour award + XP ledger, retry, self-award denial and installed-client start compatibility');

// Admin creates a stale profile cache and real synthetic historical activity only in local QA.
await admin('/rest/v1/profiles?id=eq.'+other.id,{method:'PATCH',body:{current_streak:7}});
const otherCanonical=await call('get_verified_activity_streak',{},other.token);
assert.equal(otherCanonical.current_streak,0);
assert.deepEqual(await call('check_and_unlock_achievements',{p_user_id:other.id},other.token),[]);
const dates=Array.from({length:6},(_,i)=>{
 const date=new Date(); date.setUTCDate(date.getUTCDate()-i-1); date.setUTCHours(12,0,0,0);return date.toISOString();
});
await admin('/rest/v1/xp_reward_ledger',{method:'POST',body:dates.map((created_at,i)=>({
 user_id:me.id,reward_key:'verified-fixture-streak:'+i,source:'verified_fixture',xp_amount:1,created_at,applied_at:created_at
}))});
assert.equal((await call('get_verified_activity_streak',{},sameAccount)).current_streak,7);
assert.equal((await get('profiles?select=current_streak&id=eq.'+me.id,sameAccount))[0].current_streak,0);
const streakAwards=await call('check_and_unlock_achievements',{p_user_id:me.id},sameAccount);
assert.deepEqual(streakAwards.map(a=>a.name),['On Fire']);
assert.deepEqual(await call('check_and_unlock_achievements',{p_user_id:me.id},sameAccount),[]);
assert.equal((await get('profiles?select=xp&id=eq.'+me.id,sameAccount))[0].xp,420);
assert.equal((await call('get_verified_activity_streak',{},other.token)).current_streak,0);
console.log('PASS real Auth: correct own verified streak, no stale-cache award, intact session XP and idempotent badge');
