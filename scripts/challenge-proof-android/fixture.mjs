// Actual Auth/PostgREST geographic RPC against disposable PostGIS, no hosted writes.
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
const stage=process.argv[2],evidence=process.env.EVIDENCE_DIR;
const lat=45.63,lng=-122.67;
const rpc=c=>c.rpc('get_nearby_spots',{lat,lng,radius_meters:50000});
if(stage==='seed'){
 const suffix=randomUUID().replaceAll('-','').slice(0,12),email='sq'+suffix+'@example.com',password='SqProofQA42'+suffix,username='sq_weather_owner';
 const {user}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{username}}));
 assert.equal(ok(await admin.from('profiles').select('username').eq('id',user.id).single()).username,username);
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 for(let i=0;i<30;i++){const r=await rpc(c);if(!r.error){assert.deepEqual(r.data,[]);break;}if(i===29)assert.ifError(r.error);await new Promise(r=>setTimeout(r,1000))}
 await writeFile(file,JSON.stringify({owner:{id:user.id,email,password,username}}),{mode:0o600,flag:'wx'});
}else{
 const {owner}=JSON.parse(await readFile(file,'utf8'));
 const c=createClient(api.origin,process.env.ANON_KEY,opts);
 assert.equal(ok(await c.auth.signInWithPassword({email:owner.email,password:owner.password})).user.id,owner.id);
 if(stage==='publish'){
  ok(await admin.from('skate_spots').insert([
   {id:randomUUID(),name:'QA Far Spot',latitude:lat+1,longitude:lng,rating:5,spot_type:'park'},
   {id:randomUUID(),name:'QA Third Spot',latitude:lat+0.05,longitude:lng,rating:null,spot_type:'street'},
   {id:randomUUID(),name:'QA Second Spot',latitude:lat+0.025,longitude:lng,rating:3.4,spot_type:'park'},
   {id:randomUUID(),name:'QA Nearest Spot',latitude:lat+0.01,longitude:lng,rating:4.2,spot_type:'park'}
  ]));
 }
 const rows=ok(await rpc(c)),anon=ok(await rpc(createClient(api.origin,process.env.ANON_KEY,opts)));
 assert.deepEqual(rows,anon);
 if(stage==='before')assert.deepEqual(rows,[]);
 if(stage==='publish'||stage==='relaunch'){
  assert.deepEqual(rows.map(r=>r.name),['QA Nearest Spot','QA Second Spot','QA Third Spot']);
  assert(rows.every((r,i)=>r.distance_meters>0&&r.distance_meters<50000&&(i===0||r.distance_meters>rows[i-1].distance_meters)));
  assert.deepEqual(rows.map(r=>r.rating),[4.2,3.4,null]);
  const old=await c.from('skate_spots').select('id,avg_rating,has_covered_area');
  assert.equal(old.error?.code,'42703');
 }
 await writeFile(join(evidence,stage+'.json'),JSON.stringify(rows,null,2));
 console.log('PASS actual geographic PostGIS readback '+stage);
}
