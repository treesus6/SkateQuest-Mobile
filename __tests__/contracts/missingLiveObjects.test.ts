import * as fs from 'fs';
import * as path from 'path';
const sql = fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261230010000_create_missing_moderation_seasonal_crew_objects.sql'),'utf8');
describe('missing live objects migration', () => {
  it('adds profiles.role with self-escalation guard', () => {
    expect(sql).toContain("add column if not exists role");
    expect(sql).toContain('prevent_profile_role_escalation');
  });
  it('creates moderation queue admin-only, no insert policy', () => {
    expect(sql).toContain('create table if not exists public.content_moderation_queue');
    expect(sql).toContain("p.role in ('admin','moderator')");
    expect(sql).not.toMatch(/content_moderation_queue\s+for insert/);
  });
  it('creates seasonal progress own-read, RPC writes', () => {
    expect(sql).toContain('create table if not exists public.seasonal_user_progress');
    expect(sql).toContain('user_id = auth.uid()');
    expect(sql).toContain('update_seasonal_progress');
  });
  it('crew leaderboard is security_invoker', () => {
    expect(sql).toContain('crew_leaderboard');
    expect(sql).toContain('security_invoker = true');
  });
});
