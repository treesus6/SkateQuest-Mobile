-- Disposable fixture only: project Dec 30 production block-list policy.
-- Synthetic profiles default to ordinary users; this is not an auth-role test.
alter table public.profiles add column role text not null default 'user';
drop policy "Enable read access for all users" on public.blocked_users;
create policy "Users can view own blocked users" on public.blocked_users for select to authenticated using(user_id=(select auth.uid()));
create policy "Admins can view blocked users" on public.blocked_users for select to authenticated using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role in ('admin','moderator')));
create policy "Users can block users" on public.blocked_users for insert to authenticated with check(user_id=(select auth.uid()));
create policy "Users can unblock users" on public.blocked_users for delete to authenticated using(user_id=(select auth.uid()));
revoke all on public.blocked_users from anon;
-- Prior review-only spot proposal also relies on invoker-visible block rows.
-- REVIEW ONLY; do not automatically apply. Coordinate with older clients.
-- Align legacy verified check-in visibility with location-free presence privacy.
-- Preserve own rows and public unblocked history; do not alter grants/writes.
alter policy anyone_can_view_checkins on public.live_checkins
  using (
    user_id = (select auth.uid())
    or (
      (select auth.uid()) is not null
      and exists (
        select 1 from public.profiles p where p.id = live_checkins.user_id and p.is_public is true
      )
      and not exists (
        select 1 from public.blocked_users b
        where (b.user_id = (select auth.uid()) and b.blocked_user_id = live_checkins.user_id)
           or (b.blocked_user_id = (select auth.uid()) and b.user_id = live_checkins.user_id)
      )
    )
  );

