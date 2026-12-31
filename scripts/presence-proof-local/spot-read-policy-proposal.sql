-- REVIEW ONLY; not an applied migration. Preserve existing table grants and
-- private block-list RLS. Own rows and unblocked public history stay visible.
-- The old invoker-side NOT EXISTS missed incoming blocks once block rows
-- became owner-readable only. Bind the viewer to auth.uid(), never a caller
-- supplied identity. The private-schema helper exposes only a visibility
-- boolean, not block records. row_security=off fails closed if the owner
-- cannot bypass RLS; never silently evaluate a filtered block list.
create or replace function private.can_view_public_presence(p_target uuid)
returns boolean
language sql stable security definer
set search_path = ''
set row_security = off
as $$
  select auth.uid() is not null
    and p_target is not null
    and exists (
      select 1 from public.profiles p
      where p.id = p_target and p.is_public is true
    )
    and not exists (
      select 1 from public.blocked_users b
      where (b.user_id = auth.uid() and b.blocked_user_id = p_target)
         or (b.blocked_user_id = auth.uid() and b.user_id = p_target)
    );
$$;
revoke all on function private.can_view_public_presence(uuid) from public, anon;
grant execute on function private.can_view_public_presence(uuid) to authenticated;

alter policy anyone_can_view_checkins on public.live_checkins
  using (
    user_id = (select auth.uid())
    or private.can_view_public_presence(live_checkins.user_id)
  );

alter policy skating_now_read on public.skating_now
  using (
    user_id = (select auth.uid())
    or (
      expires_at > now()
      and private.can_view_public_presence(skating_now.user_id)
    )
  );
