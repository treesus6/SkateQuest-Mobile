/* Authenticated, read-only check against an explicitly isolated QA project. */
const assert = require('node:assert/strict');
const { createClient } = require('@supabase/supabase-js');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error('Missing configuration: ' + name);
  return value;
}
async function main() {
  const project = required('QA_PROJECT_REF');
  const url = new URL(required('QA_SUPABASE_URL'));
  const production = new URL(required('PRODUCTION_SUPABASE_URL'));
  assert(/^[a-z0-9]+$/.test(project), 'Invalid QA project ref');
  assert(url.origin === 'https://' + project + '.supabase.co' && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash, 'QA URL must match the dedicated QA project');
  assert(production.hostname.endsWith('.supabase.co'), 'Production project must be explicitly identified');
  assert(url.origin !== production.origin, 'Refusing to test against production');
  const key = required('QA_SUPABASE_PUBLIC_KEY');
  if (!key.startsWith('sb_publishable_')) {
    let role;
    try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; } catch { /* Reject unrecognized key. */ }
    assert(role === 'anon', 'Only a publishable or anon key is allowed');
  }
  const fixture = required('QA_REFERRAL_CODE');
  const client = createClient(url.origin, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}});
  const {data: signed, error: authError} = await client.auth.signInWithPassword({email: required('QA_EMAIL'), password: required('QA_PASSWORD')});
  if (authError || !signed.user || !signed.session) throw new Error('QA sign-in failed');
  try {
    const {data, error} = await client.from('referrals')
      .select('id,referrer_id,referred_id,code,claimed,created_at')
      .eq('referrer_id', signed.user.id).eq('code', fixture);
    if (error) throw new Error('Referral read failed: ' + (error.code || 'unknown'));
    assert(Array.isArray(data) && data.length === 1, 'Expected exactly one seeded referral fixture');
    assert(data[0].referrer_id === signed.user.id && data[0].code === fixture, 'Fixture owner or code mismatch');
    assert(typeof data[0].id === 'string' && typeof data[0].claimed === 'boolean', 'Invalid referral response contract');
    console.log('PASS: isolated QA sign-in and authenticated referral fixture read');
  } finally {
    const {error} = await client.auth.signOut({scope: 'local'});
    if (error) throw new Error('QA session cleanup failed');
  }
}
main().catch(error => { console.error('FAIL: ' + error.message); process.exitCode = 1; });
