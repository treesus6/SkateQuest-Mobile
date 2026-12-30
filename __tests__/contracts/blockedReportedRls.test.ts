import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');
const migration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261230120000_tighten_blocked_users_reported_content_rls.sql'
  ),
  'utf8'
);

describe('blocked_users / reported_content RLS tightening migration', () => {
  it('drops the public always-true read policy on both tables', () => {
    expect(migration).toContain(
      'drop policy if exists "Enable read access for all users" on public.blocked_users'
    );
    expect(migration).toContain(
      'drop policy if exists "Enable read access for all users" on public.reported_content'
    );
    expect(migration).not.toMatch(/create policy[^;]*using \(true\)/i);
    expect(migration).not.toMatch(/create policy[^;]*to (anon|public)/i);
  });

  it('lets the blocker read, create, and remove only their own blocks', () => {
    expect(migration).toContain('create policy "Users can view own blocked users"');
    expect(migration).toContain('create policy "Users can block users"');
    expect(migration).toContain('create policy "Users can unblock users"');
    expect(migration).toContain('using (user_id = (select auth.uid()))');
    expect(migration).toContain('with check (user_id = (select auth.uid()))');
    // The blocked person must not learn who blocked them.
    expect(migration).not.toContain('blocked_user_id = (select auth.uid())');
  });

  it('lets the reporter read and file only their own reports', () => {
    expect(migration).toContain('create policy "Users can view own reports"');
    expect(migration).toContain('create policy "Users can report content"');
    expect(migration).toContain('using (reporter_id = (select auth.uid()))');
    expect(migration).toContain('with check (reporter_id = (select auth.uid()))');
    // The reported person must not learn who reported them.
    expect(migration).not.toContain('reported_user_id = (select auth.uid())');
  });

  it('gives admins/moderators read access and report review, via profiles.role', () => {
    expect(migration).toContain('create policy "Admins can view blocked users"');
    expect(migration).toContain('create policy "Admins can view reported content"');
    expect(migration).toContain('create policy "Admins can review reported content"');
    expect(migration).toContain("p.role in ('admin', 'moderator')");
  });

  it('revokes anon access and non-RLS-gated grants', () => {
    expect(migration).toContain('revoke all on public.blocked_users from anon');
    expect(migration).toContain('revoke all on public.reported_content from anon');
    expect(migration).toContain(
      'revoke truncate, references, trigger on public.blocked_users from authenticated'
    );
    expect(migration).toContain(
      'revoke truncate, references, trigger on public.reported_content from authenticated'
    );
  });
});
