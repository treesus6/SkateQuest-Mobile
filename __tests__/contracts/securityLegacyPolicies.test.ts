import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261229231900_security_tighten_legacy_policies.sql'),
  'utf8'
);

describe('legacy always-true policy tightening migration', () => {
  it('drops the moderation queue FOR ALL true policy and re-creates admin-only access', () => {
    expect(migration).toContain('drop policy if exists "Admins can manage moderation queue"');
    expect(migration).toContain("role = ''admin''");
    expect(migration).not.toMatch(/create policy[^;]*content_moderation_queue[^;]*using \(true\)/i);
  });

  it('drops the second always-true user_achievements insert policy', () => {
    expect(migration).toContain('drop policy if exists "System can create achievements"');
    expect(migration).toContain('with check (user_id = (select auth.uid()))');
  });

  it('removes direct client writes to seasonal_user_progress', () => {
    expect(migration).toContain('drop policy if exists "Service can update user progress"');
    expect(migration).toContain('drop policy if exists "Users manage own progress"');
  });

  it('sets security_invoker on aggregate views and pins get_sponsor_stats search_path', () => {
    expect(migration).toContain(
      'alter view if exists public.city_war_stats set (security_invoker = true)'
    );
    expect(migration).toContain(
      'alter view if exists public.crew_leaderboard set (security_invoker = true)'
    );
    expect(migration).toContain(
      'alter function public.get_sponsor_stats(uuid) set search_path = public, pg_temp'
    );
  });

  it('has no dead exchangeGoogleAuthCallback export (native route handles callbacks)', () => {
    const googleAuth = fs.readFileSync(path.join(root, 'lib/googleAuth.native.ts'), 'utf8');
    expect(googleAuth).not.toContain('exchangeGoogleAuthCallback');
    const callback = fs.readFileSync(
      path.join(root, 'components/auth/NativeAuthCallback.tsx'),
      'utf8'
    );
    expect(callback).toContain('completeNativeOAuthCallback');
  });
});
