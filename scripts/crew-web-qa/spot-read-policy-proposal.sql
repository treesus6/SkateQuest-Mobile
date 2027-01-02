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
