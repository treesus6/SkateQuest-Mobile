-- Tighten blocked_users / reported_content RLS (verified live 2026-12-30).
-- Both tables had a single policy, "Enable read access for all users",
-- FOR SELECT TO public USING (true): anyone (including anon) could read
-- who blocked whom and who reported whom, with the report reason/details.
-- No app code reads either table (moderationService uses user_reports and
-- content_moderation_queue), and neither table had any write policy, so
-- client block/report/review flows were impossible. Replace the public
-- read with own-row access plus admin/moderator access (profiles.role,
-- added by 20261230010000). The blocked/reported person deliberately gets
-- no read access: that would reveal the blocker/reporter to them.

alter table public.blocked_users enable row level security;
alter table public.reported_content enable row level security;

-- blocked_users: user_id is the blocker, blocked_user_id is who they blocked.
drop policy if exists "Enable read access for all users" on public.blocked_users;
drop policy if exists "Users can view own blocked users" on public.blocked_users;
create policy "Users can view own blocked users"
  on public.blocked_users for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Admins can view blocked users" on public.blocked_users;
create policy "Admins can view blocked users"
  on public.blocked_users for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('admin', 'moderator')
  ));
drop policy if exists "Users can block users" on public.blocked_users;
create policy "Users can block users"
  on public.blocked_users for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists "Users can unblock users" on public.blocked_users;
create policy "Users can unblock users"
  on public.blocked_users for delete to authenticated
  using (user_id = (select auth.uid()));
-- No update policy: a block row is created or removed, never edited.

-- reported_content: reporter_id filed it, reported_user_id is its subject.
drop policy if exists "Enable read access for all users" on public.reported_content;
drop policy if exists "Users can view own reports" on public.reported_content;
create policy "Users can view own reports"
  on public.reported_content for select to authenticated
  using (reporter_id = (select auth.uid()));
drop policy if exists "Admins can view reported content" on public.reported_content;
create policy "Admins can view reported content"
  on public.reported_content for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('admin', 'moderator')
  ));
drop policy if exists "Users can report content" on public.reported_content;
create policy "Users can report content"
  on public.reported_content for insert to authenticated
  with check (reporter_id = (select auth.uid()));
drop policy if exists "Admins can review reported content" on public.reported_content;
create policy "Admins can review reported content"
  on public.reported_content for update to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('admin', 'moderator')
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role in ('admin', 'moderator')
  ));
-- No delete policy: moderation records are kept; service role can purge.

-- Defense in depth: anon has no use for either table, and TRUNCATE /
-- REFERENCES / TRIGGER grants are not gated by RLS at all.
revoke all on public.blocked_users from anon;
revoke all on public.reported_content from anon;
revoke truncate, references, trigger on public.blocked_users from authenticated;
revoke truncate, references, trigger on public.reported_content from authenticated;
