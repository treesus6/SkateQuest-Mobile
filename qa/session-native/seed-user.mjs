import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const url=new URL(process.env.API_URL || '');
assert.equal(url.protocol,'http:');assert.ok(['127.0.0.1','localhost'].includes(url.hostname));assert.equal(url.port,'54321');
const key=process.env.SERVICE_ROLE_KEY;assert.ok(key);
const email='session-native-'+randomUUID().slice(0,8)+'@example.test';
const password='Qa'+randomUUID()+'9';
async function call(path,body) {
 const response=await fetch(new URL(path,url),{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.ok(response.ok,'Local fixture setup failed '+path+' '+response.status);
 const data=await response.text();return data?JSON.parse(data):null;
}
const auth=await call('/auth/v1/admin/users',{email,password,email_confirm:true});const userId=auth.id||auth.user?.id;assert.match(userId,/^[0-9a-f-]{36}$/);
await call('/rest/v1/profiles',{id:userId,username:'native_session_qa'});
writeFileSync(process.env.QA_USER_FILE,JSON.stringify({email,password,userId}),{mode:0o600});
console.log('PASS local synthetic native login created');
