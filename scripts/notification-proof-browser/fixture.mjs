import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const api = new URL(process.env.API_URL);
assert.equal(api.origin, 'http://127.0.0.1:54321');
assert.equal(api.pathname, '/');
const {createClient} = createRequire(join(process.env.CHECKOUT,'package.json'))('@supabase/supabase-js');
const options = {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const state = JSON.parse(await readFile(process.env.FIXTURE_STATE,'utf8'));
const must = result => {assert.ifError(result.error); return result.data;};
const labels = ['QA A private false','QA A private null','QA B private false'];
if(process.argv[2] === 'seed'){
  const admin = createClient(api.origin,process.env.SERVICE_ROLE_KEY,options);
  must(await admin.from('notifications').insert([
    {user_id:state.skater.id,type:'system',title:labels[0],body:'Synthetic owner A only',read:false},
    {user_id:state.skater.id,type:'system',title:labels[1],body:'Synthetic owner A only',read:null},
    {user_id:state.peer.id,type:'system',title:labels[2],body:'Synthetic owner B only',read:false},
  ]));
 }else if(process.argv[2] === 'insert-late'){
  // Called only after the actual owner PATCH has committed, before the app receives its response.
  const admin = createClient(api.origin,process.env.SERVICE_ROLE_KEY,options);
  must(await admin.from('notifications').insert({
    user_id:state.skater.id,type:'system',title:'QA A late arrival',body:'Synthetic after mark-all update',read:false,
  }));
}else{
  const stage = process.argv[2];
  assert(['marked','switched','overlap','marked-overlap','switched-overlap'].includes(stage));
  const read = async account => {
    const client=createClient(api.origin,process.env.ANON_KEY,options);
    const {user}=must(await client.auth.signInWithPassword({email:account.email,password:account.password}));
    assert.equal(user.id,account.id);
    const rows=must(await client.from('notifications').select('title,read').order('title'));
    await client.auth.signOut({scope:'local'});
    return rows;
  };
  const a=await read(state.skater), b=await read(state.peer);
  const expected = [{title:labels[0],read:true},{title:labels[1],read:true}];
  if (['overlap','marked-overlap','switched-overlap'].includes(stage)) {
    expected.unshift({title:'QA A late arrival',read:stage !== 'overlap'});
  }
  assert.deepEqual(a,expected);
  assert.deepEqual(b,[{title:labels[2],read:false}]);
  await writeFile(join(process.env.EVIDENCE_DIR,stage+'.json'),JSON.stringify({stage,a,b},null,2));
  console.log('PASS fresh authenticated readback '+stage+'; own rows read, peer unchanged, no cross-account rows.');
}
