-- One location-free skating status per user; never counts as a verified spot visit or reward.
create table public.skating_now (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  constraint skating_now_one_hour check (expires_at = started_at + interval '1 hour')
);
create index skating_now_expiry_idx on public.skating_now(expires_at);
alter table public.skating_now enable row level security;
revoke all on public.skating_now from public, anon, authenticated;
grant select, delete on public.skating_now to authenticated;
grant select, insert, update, delete on public.skating_now to service_role;
create policy skating_now_read on public.skating_now for select to authenticated
using (
  user_id = (select auth.uid())
  or (
    expires_at > now() and (select auth.uid()) is not null
    and exists (select 1 from public.profiles p where p.id = skating_now.user_id and p.is_public is true)
    and not exists (
      select 1 from public.blocked_users b
      where (b.user_id = (select auth.uid()) and b.blocked_user_id = skating_now.user_id)
         or (b.blocked_user_id = (select auth.uid()) and b.user_id = skating_now.user_id)
    )
  )
);
create policy skating_now_delete_own on public.skating_now for delete to authenticated
using (user_id = (select auth.uid()));

-- Internal privileged helper: time and identity are server-controlled. End a
-- stale location broadcast atomically, without changing visit or XP history.
create or replace function private.start_skating_now()
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_expiry timestamptz;
begin
  if v_user is null then raise exception 'Sign in to share skating status'; end if;
  if not exists (select 1 from public.profiles where id = v_user) then
    raise exception 'Create your profile first';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 71));
  update public.live_checkins set expires_at = v_now
    where user_id = v_user and expires_at > v_now;
  insert into public.skating_now(user_id, started_at, expires_at)
    values (v_user, v_now, v_now + interval '1 hour')
    on conflict (user_id) do update
    set started_at = excluded.started_at, expires_at = excluded.expires_at
    returning expires_at into v_expiry;
  return v_expiry;
end;
$$;
revoke all on function private.start_skating_now() from public, anon;
grant execute on function private.start_skating_now() to authenticated;
create or replace function public.start_skating_now()
returns timestamptz language sql security invoker set search_path = '' as $$
  select private.start_skating_now();
$$;
revoke all on function public.start_skating_now() from public, anon;
grant execute on function public.start_skating_now() to authenticated;

-- Preserve one mode at a time even when a verified spot check-in is made from
-- another screen/client. The existing verified check-in reward path is unchanged.
create or replace function private.clear_skating_now_on_spot_checkin()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.user_id is not null and new.expires_at > now() then
    delete from public.skating_now where user_id = new.user_id;
  end if;
  return new;
end;
$$;
revoke all on function private.clear_skating_now_on_spot_checkin() from public, anon, authenticated;
create trigger trg_clear_skating_now_on_spot_checkin
after insert or update of expires_at on public.live_checkins
for each row execute function private.clear_skating_now_on_spot_checkin();
