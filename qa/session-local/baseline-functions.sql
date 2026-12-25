CREATE OR REPLACE FUNCTION public.calculate_level(xp_amount integer)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    -- Level formula: sqrt(xp / 100)
    -- Level 1: 0 XP, Level 2: 100 XP, Level 3: 400 XP, Level 10: 10000 XP
    RETURN GREATEST(1, FLOOR(SQRT(xp_amount / 100.0)) + 1)::INTEGER;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_and_unlock_achievements(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare a record; metric int; unlocked jsonb:='[]'::jsonb; begin if auth.uid() is null or auth.uid()<>p_user_id then raise exception 'not authorized'; end if; for a in select * from achievements where not exists(select 1 from user_achievements ua where ua.user_id=p_user_id and ua.achievement_id=achievements.id) loop metric:=null; case a.requirement_type when 'streak_days' then select coalesce(current_streak,0) into metric from profiles where id=p_user_id; when 'tricks_landed' then select coalesce(tricks_landed,0) into metric from profiles where id=p_user_id; when 'park_visits' then select coalesce(parks_visited,0) into metric from profiles where id=p_user_id; when 'session_count' then select coalesce(total_sessions,0) into metric from profiles where id=p_user_id; when 'sessions_completed' then select coalesce(total_sessions,0) into metric from profiles where id=p_user_id; when 'spots_owned' then select count(distinct spot_id)::int into metric from spot_claims where user_id=p_user_id and (expires_at is null or expires_at>now()); when 'votes_cast' then select count(*)::int into metric from clip_votes where user_id=p_user_id; else metric:=null; end case; if metric is not null and metric>=a.requirement_value then insert into user_achievements(user_id,achievement_id,unlocked_at) select p_user_id,a.id,now() where not exists(select 1 from user_achievements where user_id=p_user_id and achievement_id=a.id); unlocked:=unlocked||jsonb_build_array(jsonb_build_object('id',a.id,'name',a.name)); end if; end loop; return unlocked; end $function$;

CREATE OR REPLACE FUNCTION public.finish_skate_activity_session(p_session_id uuid, p_trick_count integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
  v_active_seconds integer;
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
  v_active_seconds := greatest(
    0,
    floor(extract(epoch from (now() - v_session.started_at)))::integer
      - coalesce(v_session.paused_total_seconds, 0)
      - case when v_session.paused_at is not null
          then greatest(0, floor(extract(epoch from (now() - v_session.paused_at)))::integer)
          else 0 end
  );
  -- Never drop tricks the server already persisted (e.g. logged before the
  -- app was killed and resumed with a stale local counter).
  v_tricks := greatest(v_tricks, coalesce(v_session.trick_count, 0));

  v_minutes := greatest(0, least(60, floor(v_active_seconds / 60)::integer));
  v_xp := least(120, v_minutes * 2);

  update public.skate_activity_sessions
  set ended_at = now(),
      duration_minutes = v_minutes,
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
  set total_sessions = coalesce(total_sessions,0) + 1,
      total_hours_skated = coalesce(total_hours_skated,0) + (v_minutes::numeric / 60.0)
  where id = v_user_id;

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
    'already_completed', false
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_active_skate_activity_session()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  select * into v_session
  from public.skate_activity_sessions
  where user_id = v_user
    and status = 'active'
  order by started_at desc
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'session_id', v_session.id,
    'spot_id', v_session.spot_id,
    'spot_name', v_session.spot_name,
    'started_at', v_session.started_at,
    'paused_total_seconds', v_session.paused_total_seconds,
    'paused_at', v_session.paused_at,
    'trick_count', v_session.trick_count
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.increment_user_xp(p_user_id uuid, p_xp_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ledger_id uuid;
begin
  if p_user_id is null then raise exception 'User is required'; end if;
  if p_xp_amount is null or p_xp_amount <= 0 or p_xp_amount > 500 then
    raise exception 'XP increment must be between 1 and 500';
  end if;

  select x.id into v_ledger_id
  from public.xp_reward_ledger x
  where x.user_id=p_user_id
    and x.xp_amount=p_xp_amount
    and x.applied_at is null
  order by x.created_at desc
  limit 1
  for update skip locked;

  if v_ledger_id is null then
    raise exception 'No unapplied reward-ledger entry matches this XP increment';
  end if;

  update public.xp_reward_ledger
  set applied_at=now()
  where id=v_ledger_id and applied_at is null;
  if not found then raise exception 'Reward-ledger entry was already consumed'; end if;

  perform set_config('skatequest.allow_xp_increase','1',true);
  update public.profiles
  set xp=coalesce(xp,0)+p_xp_amount,
      level=public.calculate_level(coalesce(xp,0)+p_xp_amount),
      updated_at=now()
  where id=p_user_id;
  if not found then raise exception 'Profile not found'; end if;
  perform set_config('skatequest.allow_xp_increase','0',true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_skate_session_trick(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
  v_new_trick_count integer;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  select * into v_session
  from public.skate_activity_sessions
  where id = p_session_id and user_id = v_user
  for update;
  if not found then raise exception 'session not found'; end if;
  if v_session.status <> 'active' then raise exception 'session is not active'; end if;
  if v_session.paused_at is not null then raise exception 'session is paused'; end if;

  insert into public.skate_session_tricks (session_id, user_id)
  values (v_session.id, v_user);

  update public.skate_activity_sessions
  set trick_count = trick_count + 1
  where id = v_session.id and status = 'active'
  returning trick_count into v_new_trick_count;
  if not found then raise exception 'session trick log raced; try again'; end if;

  return jsonb_build_object(
    'session_id', v_session.id,
    'trick_count', v_new_trick_count
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.pause_skate_activity_session(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  select * into v_session
  from public.skate_activity_sessions
  where id = p_session_id and user_id = v_user
  for update;
  if not found then raise exception 'session not found'; end if;
  if v_session.status <> 'active' then raise exception 'session is not active'; end if;
  if v_session.paused_at is not null then
    return jsonb_build_object(
      'session_id', v_session.id,
      'paused', true,
      'paused_at', v_session.paused_at,
      'paused_total_seconds', v_session.paused_total_seconds
    );
  end if;

  update public.skate_activity_sessions
  set paused_at = now()
  where id = v_session.id and status = 'active' and paused_at is null
  returning * into v_session;
  if not found then raise exception 'session pause raced; try again'; end if;

  return jsonb_build_object(
    'session_id', v_session.id,
    'paused', true,
    'paused_at', v_session.paused_at,
    'paused_total_seconds', v_session.paused_total_seconds
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.resume_skate_activity_session(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  select * into v_session
  from public.skate_activity_sessions
  where id = p_session_id and user_id = v_user
  for update;
  if not found then raise exception 'session not found'; end if;
  if v_session.status <> 'active' then raise exception 'session is not active'; end if;
  if v_session.paused_at is null then
    return jsonb_build_object(
      'session_id', v_session.id,
      'resumed', true,
      'paused_total_seconds', v_session.paused_total_seconds
    );
  end if;

  update public.skate_activity_sessions
  set paused_total_seconds = v_session.paused_total_seconds
        + greatest(0, floor(extract(epoch from (now() - v_session.paused_at)))::integer),
      paused_at = null
  where id = v_session.id and status = 'active' and paused_at is not null
  returning * into v_session;
  if not found then raise exception 'session resume raced; try again'; end if;

  return jsonb_build_object(
    'session_id', v_session.id,
    'resumed', true,
    'paused_total_seconds', v_session.paused_total_seconds
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_skate_activity_session(p_spot_id uuid DEFAULT NULL::uuid, p_spot_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_session public.skate_activity_sessions%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  -- Live-only behavior (kept): cancel stale sessions older than 12 hours.
  update public.skate_activity_sessions
  set status = 'cancelled', ended_at = now()
  where user_id = v_user
    and status = 'active'
    and started_at < now() - interval '12 hours';

  -- One live session per user: resume the active one instead of starting a
  -- duplicate.
  select * into v_session
  from public.skate_activity_sessions
  where user_id = v_user
    and status = 'active'
  order by started_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'session_id', v_session.id,
      'started_at', v_session.started_at,
      'resumed', true,
      'spot_name', v_session.spot_name,
      'paused_total_seconds', v_session.paused_total_seconds,
      'paused_at', v_session.paused_at,
      'trick_count', v_session.trick_count
    );
  end if;

  begin
    insert into public.skate_activity_sessions (user_id, spot_id, spot_name)
    values (v_user, p_spot_id, nullif(trim(p_spot_name), ''))
    returning * into v_session;
  exception when unique_violation then
    -- A concurrent start won the race: resume the session it created.
    select * into v_session
    from public.skate_activity_sessions
    where user_id = v_user
      and status = 'active'
    order by started_at desc
    limit 1;
    if not found then
      raise;
    end if;
    return jsonb_build_object(
      'session_id', v_session.id,
      'started_at', v_session.started_at,
      'resumed', true,
      'spot_name', v_session.spot_name,
      'paused_total_seconds', v_session.paused_total_seconds,
      'paused_at', v_session.paused_at,
      'trick_count', v_session.trick_count
    );
  end;

  return jsonb_build_object(
    'session_id', v_session.id,
    'started_at', v_session.started_at,
    'resumed', false,
    'spot_name', v_session.spot_name,
    'paused_total_seconds', v_session.paused_total_seconds,
    'paused_at', v_session.paused_at,
    'trick_count', v_session.trick_count
  );
end;
$function$;

-- Exact live canonical activity streak body, verified against catalog.
create or replace function public.get_verified_activity_streak()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
with activity_dates as (
  select distinct created_at::date as activity_date
  from public.xp_reward_ledger
  where user_id = auth.uid()

  union
  select distinct approved_at::date
  from public.challenge_submissions
  where user_id = auth.uid() and status = 'APPROVED' and approved_at is not null

  union
  select distinct approved_at::date
  from public.bounty_submissions
  where user_id = auth.uid() and status = 'APPROVED' and approved_at is not null

  union
  select distinct reviewed_at::date
  from public.spot_claim_submissions
  where user_id = auth.uid() and status = 'APPROVED' and reviewed_at is not null

  union
  select distinct reviewed_at::date
  from public.bingo_cell_submissions
  where user_id = auth.uid() and status = 'APPROVED' and reviewed_at is not null
),
numbered as (
  select activity_date,
         activity_date - (row_number() over (order by activity_date))::integer as streak_group
  from activity_dates
),
groups as (
  select streak_group,
         min(activity_date) as start_date,
         max(activity_date) as end_date,
         count(*)::integer as streak_length
  from numbered
  group by streak_group
),
summary as (
  select
    coalesce(max(streak_length), 0)::integer as longest_streak,
    coalesce(
      max(streak_length) filter (
        where end_date = (select max(activity_date) from activity_dates)
          and end_date >= current_date - 1
      ),
      0
    )::integer as current_streak,
    (select max(activity_date) from activity_dates) as last_active_date
  from groups
),
recent as (
  select coalesce(jsonb_agg(activity_date order by activity_date), '[]'::jsonb) as active_dates
  from activity_dates
  where activity_date >= current_date - 6
)
select jsonb_build_object(
  'current_streak', summary.current_streak,
  'longest_streak', summary.longest_streak,
  'last_active_date', summary.last_active_date,
  'active_dates', recent.active_dates,
  'logged_today', exists(select 1 from activity_dates where activity_date = current_date)
)
from summary cross join recent;
$$;
revoke all on function public.get_verified_activity_streak() from public,anon;
grant execute on function public.get_verified_activity_streak() to authenticated;
