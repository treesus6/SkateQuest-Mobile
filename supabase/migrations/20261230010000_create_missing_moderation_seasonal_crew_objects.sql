-- Objects app code/migrations reference but live DB lacked (verified 2026-12-30):
-- ModerationQueueScreen reads profiles.role; moderationService reads/updates
-- content_moderation_queue; migration 005 defined seasonal_user_progress;
-- crew_leaderboard was referenced by security work. Create them with safe RLS.

alter table public.profiles
  add column if not exists role text not null default 'user'
  check (role in ('user','admin','moderator','pro'));

-- Prevent self-escalation: only an existing admin (or service role, auth.uid() null
-- in Management API / service contexts) may change role.
create or replace function public.prevent_profile_role_escalation()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Only an admin can change profile role';
  end if;
  return new;
end $$;
drop trigger if exists profiles_prevent_role_escalation on public.profiles;
create trigger profiles_prevent_role_escalation
  before update of role on public.profiles
  for each row execute function public.prevent_profile_role_escalation();

create table if not exists public.content_moderation_queue (
  id uuid primary key default gen_random_uuid(),
  content_type text not null check (content_type in ('message','post','profile','comment','review')),
  content_id text not null,
  user_id uuid references public.profiles(id) on delete set null,
  content_preview text,
  reason_flagged text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','flagged')),
  moderator_id uuid references public.profiles(id) on delete set null,
  moderator_action text,
  actioned_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_moderation_queue_status_created
  on public.content_moderation_queue(status, created_at);
alter table public.content_moderation_queue enable row level security;
drop policy if exists "Admins can view moderation queue" on public.content_moderation_queue;
create policy "Admins can view moderation queue" on public.content_moderation_queue
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','moderator')));
drop policy if exists "Admins can update moderation queue" on public.content_moderation_queue;
create policy "Admins can update moderation queue" on public.content_moderation_queue
  for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','moderator')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','moderator')));
-- No insert/delete policy: inserts are service-role only.
do $$ begin
  alter publication supabase_realtime add table public.content_moderation_queue;
exception when duplicate_object then null; when undefined_object then null; end $$;

create table if not exists public.seasonal_user_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  seasonal_event_id uuid not null references public.seasonal_events(id) on delete cascade,
  progress_value int not null default 0 check (progress_value >= 0),
  current_tier int not null default 0 check (current_tier between 0 and 5),
  max_tier_reached int not null default 0 check (max_tier_reached between 0 and 5),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, seasonal_event_id)
);
create index if not exists idx_seasonal_user_progress_event_tier
  on public.seasonal_user_progress(seasonal_event_id, current_tier desc);
alter table public.seasonal_user_progress enable row level security;
drop policy if exists "Users can view own seasonal progress" on public.seasonal_user_progress;
create policy "Users can view own seasonal progress" on public.seasonal_user_progress
  for select to authenticated using (user_id = auth.uid());
-- No client insert/update/delete: writes go through update_seasonal_progress RPC.

-- Preserve existing RPC contract (void, own-user only, achievement insert) and
-- now also record progress so seasonal_user_progress is real, not dead schema.
create or replace function public.update_seasonal_progress(p_user_id uuid, p_event_id uuid, p_points integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_progress int; v_tier int;
begin
  if auth.uid() is distinct from p_user_id then
    raise exception 'Cannot update another user''s seasonal progress';
  end if;
  insert into public.seasonal_user_progress (user_id, seasonal_event_id, progress_value)
  values (p_user_id, p_event_id, greatest(p_points,0))
  on conflict (user_id, seasonal_event_id) do update
    set progress_value = public.seasonal_user_progress.progress_value + greatest(p_points,0),
        updated_at = now()
  returning progress_value into v_progress;
  v_tier := case when v_progress>=25 then 5 when v_progress>=20 then 4
                 when v_progress>=15 then 3 when v_progress>=10 then 2
                 when v_progress>=5 then 1 else 0 end;
  update public.seasonal_user_progress
     set current_tier = v_tier,
         max_tier_reached = greatest(max_tier_reached, v_tier),
         completed_at = case when v_tier=5 then coalesce(completed_at,now()) else completed_at end
   where user_id=p_user_id and seasonal_event_id=p_event_id;
  insert into public.user_achievements (user_id, achievement_id, unlocked_at)
  select p_user_id, id, now() from public.achievements where name='seasonal_progress' limit 1
  on conflict do nothing;
end $$;
revoke all on function public.update_seasonal_progress(uuid,uuid,integer) from public, anon;
grant execute on function public.update_seasonal_progress(uuid,uuid,integer) to authenticated;

create or replace view public.crew_leaderboard
with (security_invoker = true) as
select c.id as crew_id, c.name, c.color_hex,
       count(cm.user_id)::int as member_count,
       coalesce(sum(p.xp),0)::int as total_xp,
       rank() over (order by coalesce(sum(p.xp),0) desc) as rank
from public.crews c
left join public.crew_members cm on cm.crew_id = c.id
left join public.profiles p on p.id = cm.user_id and p.is_public = true
group by c.id, c.name, c.color_hex;
grant select on public.crew_leaderboard to anon, authenticated;
