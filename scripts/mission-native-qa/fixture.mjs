import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {readFile,writeFile} from 'node:fs/promises';
const api=new URL(process.env.API_URL??'');assert(api.origin==='http://127.0.0.1:54321');const {createClient}=createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};const admin=createClient(api.origin,process.env.SERVICE_ROLE_KEY,opts);const must=(name,r)=>{assert.equal(r.error,null,`${name}: ${r.error?.message}`);return r.data;};
const file=process.env.FIXTURE_STATE;const stage=process.argv[2];
if(stage==='seed'){
 const email='sq-native-'+randomUUID()+'@example.invalid';const password='QAFixture'+randomUUID().replaceAll('-','')+'9';const {user}=must('synthetic auth account',await admin.auth.admin.createUser({email,password,email_confirm:true}));must('profile without legacy public.users',await admin.from('profiles').insert({id:user.id,username:'nativeqa',skill_level:'beginner'}));
 const spots=Array.from({length:3},()=>randomUUID());must('synthetic server fixture spots',await admin.from('skate_spots').insert(spots.map((id,i)=>({id,name:`QA park ${i}`,latitude:0,longitude:i,spot_type:'PARK',status:'active',bust_risk:'LOW'}))));
 const day=new Date().toISOString().slice(0,10);must('synthetic server completed activity',await admin.from('skate_activity_sessions').insert(spots.map(spot_id=>({user_id:user.id,spot_id,started_at:day+'T00:00:00Z',ended_at:new Date(Date.now()-1000).toISOString(),active_seconds:3600,status:'completed',trick_count:2}))));
 await writeFile(file,JSON.stringify({email,password,id:user.id,year:Number(day.slice(0,4))}),{mode:0o600});console.log('Synthetic native fixture prepared.');
}else{
 const f=JSON.parse(await readFile(file,'utf8'));const c=createClient(api.origin,process.env.ANON_KEY,opts);must('fresh Auth readback',await c.auth.signInWithPassword({email:f.email,password:f.password}));
 const board=must('persisted UI mission claims',await c.rpc('get_mission_progression'));assert(board.daily.filter(m=>m.claimed).length>=3);assert.equal(board.bonus.length,2);
 if(stage==='hunt'){const hunts=must('UI virtual discovery',await c.rpc('list_virtual_spot_hunts'));assert(hunts[0].challenge_id);assert.equal(hunts[0].park_name,'Pier Park Skate Park');assert.equal(hunts[0].completed,false);const recap=must('UI passport own recap',await c.rpc('get_skate_passport_recap',{p_year:f.year}));assert.equal(recap.hunt_stamps,1);assert.deepEqual(recap.week,{sessions:3,active_minutes:180,trick_logs:6,mapped_spots:3});}
 console.log('PASS actual Android UI persisted readback:',stage);
}
