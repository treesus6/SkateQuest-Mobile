-- Synthetic projection of the live public.notifications contract only. No live data.
-- Minimum FK target: production profiles has additional fields irrelevant to this test.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  data jsonb,
  read boolean default false,
  created_at timestamp without time zone default now()
);
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated, service_role;
-- Preserve the live ACL (rwDxtm) for both API roles. No INSERT/DELETE grant.
grant select, update, truncate, references, trigger, maintain on public.notifications to anon, authenticated;
grant all on public.notifications to service_role;
create policy "Users view own notifications" on public.notifications for select to public
  using ((select auth.uid()) = user_id);
create policy "Users update own notifications" on public.notifications for update to public
  using ((select auth.uid()) = user_id);
create policy users_see_own_notifications_delete on public.notifications for delete to authenticated
  using ((select auth.uid()) = user_id);
