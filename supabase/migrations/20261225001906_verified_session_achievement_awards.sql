-- Persist uncapped, pause-aware session time and evaluate verified achievements.
-- No backfill: historic rows capped at 60 minutes may have lost the final open
-- pause duration. NULL active_seconds/timezone explicitly represent unknown facts.
begin;
alter table public.skate_activity_sessions
  add column if not exists active_seconds integer check (active_seconds >= 0),
  add column if not exists started_timezone text;

-- Additive entry point: preserve the installed Alpha's exact two-argument RPC.
-- Device timezone is a user-reported local context, not proof of location.
create or replace function public.start_skate_activity_session_with_timezone(
  p_spot_id uuid, p_spot_name text, p_timezone text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  if v_user is null then raise exception 'authentication required'; end if;
  if p_timezone is not null and not exists (
    select 1 from pg_catalog.pg_timezone_names where name = p_timezone
  ) then p_timezone := null; end if; -- Unknown local zone never blocks a session.

  v_result := public.start_skate_activity_session(p_spot_id,p_spot_name);
  -- Only the NEW start captures timezone. Never change a resumed session.
  if not coalesce((v_result->>'resumed')::boolean,false) then
    update public.skate_activity_sessions
    set started_timezone=p_timezone
    where id=(v_result->>'session_id')::uuid and user_id=v_user and status='active';
  end if;
  return v_result;
end;
$$;
revoke all on function public.start_skate_activity_session_with_timezone(uuid,text,text) from public,anon;
grant execute on function public.start_skate_activity_session_with_timezone(uuid,text,text) to authenticated;

-- Historical migration returns integer; live already returns JSONB.
-- Recreate using the original endpoint, plus both live and client ID fields.
drop function if exists public.check_and_unlock_achievements(uuid);
create function public.check_and_unlock_achievements(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a record;
  v_metric integer;
  v_new_id uuid;
  v_awards jsonb := '[]'::jsonb;
  v_reward_rows integer;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not authorized'; end if;
  -- Serialize checkers per profile before inserting awards or XP.
  perform 1 from public.profiles where id=p_user_id for update;
  if not found then raise exception 'profile not found'; end if;
  for a in select * from public.achievements
    where not exists (select 1 from public.user_achievements ua
      where ua.user_id=p_user_id and ua.achievement_id=achievements.id)
    order by id
  loop
    v_metric := null;
    case a.requirement_type
      -- Same server-verified streak used by the Home/profile UI; never trust a stale cache.
      when 'streak_days' then v_metric := coalesce((public.get_verified_activity_streak()->>'current_streak')::integer,0);
      when 'tricks_landed' then select coalesce(tricks_landed,0) into v_metric from public.profiles where id=p_user_id;
      when 'park_visits' then select coalesce(parks_visited,0) into v_metric from public.profiles where id=p_user_id;
      when 'session_count', 'sessions_completed' then
        select count(*)::int into v_metric from public.skate_activity_sessions s
        where s.user_id=p_user_id and s.status='completed'
          and coalesce(s.active_seconds,s.duration_minutes::bigint*60,0)>0;
      when 'session_duration' then
        select coalesce(max(s.active_seconds/60),0) into v_metric from public.skate_activity_sessions s
        where s.user_id=p_user_id and s.status='completed' and s.active_seconds is not null;
      when 'early_session' then
        select count(*)::int into v_metric from public.skate_activity_sessions s
        where s.user_id=p_user_id and s.status='completed' and s.active_seconds>0
          and s.started_timezone is not null
          and (s.started_at at time zone s.started_timezone)::time < time '08:00:00';
      when 'night_session' then
        select count(*)::int into v_metric from public.skate_activity_sessions s
        where s.user_id=p_user_id and s.status='completed' and s.active_seconds>0
          and s.started_timezone is not null
          and (s.started_at at time zone s.started_timezone)::time > time '22:00:00';
      when 'spots_owned' then
        select count(distinct spot_id)::int into v_metric from public.spot_claims
        where user_id=p_user_id and (expires_at is null or expires_at>now());
      when 'votes_cast' then select count(*)::int into v_metric from public.clip_votes where user_id=p_user_id;
      when 'join_crew', 'crew_joined' then
        select count(distinct crew_id)::int into v_metric from public.crew_members where user_id=p_user_id;
      when 'crew_created' then
        select count(*)::int into v_metric from public.crews where created_by=p_user_id;
      -- kings_crowned, diy_fixed, throne_defended: no verified event contract
      -- is established here. Do not invent evidence or auto-grant.
      else v_metric:=null;
    end case;
    if v_metric is not null and v_metric>=a.requirement_value then
      v_new_id := null;
      insert into public.user_achievements(user_id,achievement_id,unlocked_at)
      values(p_user_id,a.id,now())
      on conflict(user_id,achievement_id) do nothing returning id into v_new_id;
      if v_new_id is not null then
        -- Session badges have explicit configured XP rewards <= 500. Keep
        -- legacy non-session reward behavior unchanged pending its own audit.
        if a.requirement_type in ('session_count','sessions_completed','session_duration','early_session','night_session')
          and a.xp_reward between 1 and 500 then
          insert into public.xp_reward_ledger(user_id,reward_key,source,xp_amount)
          values(p_user_id,'achievement:'||a.id::text,'session_achievement',a.xp_reward)
          on conflict(user_id,reward_key) do nothing;
          get diagnostics v_reward_rows = row_count;
          if v_reward_rows=1 then perform public.increment_user_xp(p_user_id,a.xp_reward); end if;
        end if;
        v_awards := v_awards || jsonb_build_array(jsonb_build_object(
          'id',a.id,'achievement_id',a.id,'name',a.name));
      end if;
    end if;
  end loop;
  return v_awards;
end;
$$;
revoke all on function public.check_and_unlock_achievements(uuid) from public,anon;
grant execute on function public.check_and_unlock_achievements(uuid) to authenticated;

-- A badge is proof of server-verified activity, not a client-writable trophy.
drop policy if exists "System can insert user achievements" on public.user_achievements;
drop policy if exists "Users can update their own achievements" on public.user_achievements;
revoke insert,update,delete on public.user_achievements from public,anon,authenticated;

create or replace function public.finish_skate_activity_session(
  p_session_id uuid,
  p_trick_count integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
  v_active_seconds integer;
  v_open_pause_seconds integer;
  v_new_awards jsonb;
  v_minutes integer;
  v_xp integer;
  v_tricks integer := greatest(coalesce(p_trick_count,0),0);
  v_reward_rows integer := 0;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;

  select * into v_session
  from public.skate_activity_sessions
  where id = p_session_id and user_id = v_user_id
  for update;
  if not found then raise exception 'session not found'; end if;

  if v_session.status = 'completed' then
    return jsonb_build_object(
      'session_id', v_session.id,
      'duration_minutes', v_session.duration_minutes,
      'xp_awarded', v_session.xp_awarded,
      'trick_count', v_session.trick_count,
      'already_completed', true
    );
  end if;
  if v_session.status <> 'active' then raise exception 'session is not active'; end if;

  -- Active time only: wall-clock time minus all paused time, including an
  -- open pause if the session is finished while paused.
  v_open_pause_seconds := case when v_session.paused_at is not null
    then greatest(0, floor(extract(epoch from (now() - v_session.paused_at)))::integer)
    else 0 end;
  v_active_seconds := greatest(0,
    floor(extract(epoch from (now() - v_session.started_at)))::integer
      - coalesce(v_session.paused_total_seconds, 0)
      - v_open_pause_seconds);
  -- Never drop tricks the server already persisted (e.g. logged before the
  -- app was killed and resumed with a stale local counter).
  v_tricks := greatest(v_tricks, coalesce(v_session.trick_count, 0));

  v_minutes := floor(v_active_seconds / 60)::integer;
  v_xp := least(120, v_minutes * 2);

  update public.skate_activity_sessions
  set ended_at = now(),
      duration_minutes = v_minutes,
      active_seconds = v_active_seconds,
      paused_total_seconds = coalesce(v_session.paused_total_seconds,0) + v_open_pause_seconds,
      trick_count = v_tricks,
      xp_awarded = v_xp,
      paused_at = null,
      status = 'completed'
  where id = v_session.id and status = 'active';

  if not found then raise exception 'session completion raced; try again'; end if;

  if v_xp > 0 then
    insert into public.xp_reward_ledger(user_id,reward_key,source,xp_amount)
    values(
      v_user_id,
      'skate_activity_session:'||v_session.id::text,
      'skate_activity_session',
      v_xp
    )
    on conflict(user_id,reward_key) do nothing;
    get diagnostics v_reward_rows = row_count;
    if v_reward_rows = 1 then
      perform public.increment_user_xp(v_user_id,v_xp);
    end if;
  end if;

  update public.profiles
  set total_sessions = coalesce(total_sessions,0) + case when v_active_seconds > 0 then 1 else 0 end,
      total_hours_skated = coalesce(total_hours_skated,0) + (v_active_seconds::numeric / 3600.0)
  where id = v_user_id;

  -- Awards are evaluated from committed session state in this transaction.
  v_new_awards := public.check_and_unlock_achievements(v_user_id);

  insert into public.activity_feed(
    user_id,
    activity_type,
    title,
    description,
    xp_earned
  )
  values(
    v_user_id,
    'skate_session',
    'Completed a skate session',
    v_minutes::text || ' min · ' || v_tricks::text || ' tricks logged',
    case when v_reward_rows = 1 then v_xp else 0 end
  );

  return jsonb_build_object(
    'session_id', v_session.id,
    'duration_minutes', v_minutes,
    'xp_awarded', case when v_reward_rows = 1 then v_xp else 0 end,
    'trick_count', v_tricks,
    'new_achievements', v_new_awards,
    'already_completed', false
  );
end;
$$;

revoke all on function public.finish_skate_activity_session(uuid,integer)
  from public,anon;
grant execute on function public.finish_skate_activity_session(uuid,integer)
  to authenticated,service_role;

commit;
