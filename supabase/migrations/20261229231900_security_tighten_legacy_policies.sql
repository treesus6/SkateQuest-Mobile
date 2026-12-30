-- Tighten legacy always-true policies found by the PR #495 contract tests.
-- Permissive policies are OR-combined, so a single USING (true) write policy
-- silently defeats every narrower policy on the same table.

-- content_moderation_queue: "Admins can manage moderation queue" was
-- FOR ALL USING (true) with no role restriction, granting anon/authenticated
-- full read/write/delete. The app only reads/updates as an admin
-- (lib/moderationService.ts); inserts are a service-role/server concern.
drop policy if exists "Admins can manage moderation queue" on public.content_moderation_queue;
drop policy if exists "Admins can view moderation queue" on public.content_moderation_queue;
drop policy if exists "Admins can update moderation decisions" on public.content_moderation_queue;
create policy "Admins can view moderation queue"
  on public.content_moderation_queue for select to authenticated
  using (exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'));
create policy "Admins can update moderation decisions"
  on public.content_moderation_queue for update to authenticated
  using (exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'))
  with check (exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'));

-- user_achievements: the 2026-07-19 fix replaced one always-true insert
-- policy, but a second one ("System can create achievements") remained, so
-- anyone could still grant any achievement to any user_id.
drop policy if exists "System can create achievements" on public.user_achievements;
drop policy if exists "System can insert user achievements" on public.user_achievements;
create policy "System can insert user achievements"
  on public.user_achievements for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists "Users can update their own achievements" on public.user_achievements;
create policy "Users can update their own achievements"
  on public.user_achievements for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- seasonal_user_progress: "Service can update user progress" allowed any
-- authenticated user to update anyone's progress, and "Users manage own
-- progress" (FOR ALL) let users write their own progress/tiers directly.
-- Writes belong to security-definer RPCs / service role; clients only read.
drop policy if exists "Service can update user progress" on public.seasonal_user_progress;
drop policy if exists "Users manage own progress" on public.seasonal_user_progress;

-- Aggregate views must respect the caller's RLS (e.g. private profiles must
-- not contribute XP) instead of running with the view owner's rights.
alter view if exists public.city_war_stats set (security_invoker = true);
alter view if exists public.crew_leaderboard set (security_invoker = true);

-- Pin search_path on the security-definer sponsor stats function so a
-- caller-controlled search_path cannot shadow the tables it reads.
do $$
begin
  if to_regprocedure('public.get_sponsor_stats(uuid)') is not null then
    execute 'alter function public.get_sponsor_stats(uuid) set search_path = public, pg_temp';
  end if;
end $$;
