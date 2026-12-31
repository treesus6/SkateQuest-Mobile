-- Disposable fixture only. Relevant catalog-projected schema and exact live RPC definitions
-- captured 2026-12-29. Other passport/mission/badge/progression triggers are intentionally
-- not recreated by this focused test; no production migration or privilege change.
create extension if not exists postgis with schema public;
do $$ begin if not exists(select 1 from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='postgis' and n.nspname='public') then raise exception 'Expected public PostGIS schema'; end if; end $$;
alter table public.profiles add column xp integer default 0, add column level integer default 1, add column updated_at timestamptz default now();
create table public.skate_spots(id uuid primary key default gen_random_uuid(),name text not null,latitude double precision not null,longitude double precision not null);
create table public.skateparks(id uuid primary key default gen_random_uuid());
create table public.park_visits(id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id) on delete cascade,spot_id uuid references public.skate_spots(id),park_id uuid references public.skateparks(id) on delete cascade,session_start timestamptz default now(),constraint park_visits_has_location check(park_id is not null or spot_id is not null));
create table public.xp_reward_ledger(id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id) on delete cascade,reward_key text not null,source text not null,xp_amount integer not null check(xp_amount>0 and xp_amount<=500),created_at timestamptz not null default now(),applied_at timestamptz,unique(user_id,reward_key));
alter table public.skate_spots enable row level security;
alter table public.skateparks enable row level security;
alter table public.park_visits enable row level security;
alter table public.xp_reward_ledger enable row level security;
revoke all on public.skate_spots,public.skateparks,public.park_visits,public.xp_reward_ledger from public,anon,authenticated;
grant select,insert,update,delete on public.skate_spots,public.skateparks,public.park_visits,public.xp_reward_ledger to service_role;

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

CREATE OR REPLACE FUNCTION public.verified_live_check_in(p_spot_id uuid, p_latitude double precision, p_longitude double precision, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
  v_checkin_id uuid;
  v_message text := nullif(btrim(coalesce(p_message,'')), '');
begin
  if v_user is null then
    raise exception 'authentication required';
  end if;
  if v_message is not null and char_length(v_message) > 280 then
    raise exception 'check-in message is too long';
  end if;

  v_result := public.verified_web_check_in(p_spot_id, p_latitude, p_longitude);
  v_checkin_id := nullif(v_result->>'checkin_id','')::uuid;

  if v_checkin_id is not null then
    update public.live_checkins
    set message = v_message
    where id = v_checkin_id and user_id = v_user;
  end if;

  return v_result || jsonb_build_object('message', v_message);
end;
$function$;

CREATE OR REPLACE FUNCTION public.verified_web_check_in(p_spot_id uuid, p_latitude double precision, p_longitude double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_user_id uuid:=auth.uid();v_spot public.skate_spots%rowtype;v_distance double precision;v_checkin_id uuid;v_rewarded boolean:=false;
begin
 if v_user_id is null then raise exception 'authentication required';end if;
 if p_latitude is null or p_longitude is null or not(p_latitude between -90 and 90) or not(p_longitude between -180 and 180) then raise exception 'invalid coordinates';end if;
 perform pg_advisory_xact_lock(hashtextextended(v_user_id::text,71));
 select * into v_spot from public.skate_spots where id=p_spot_id;
 if not found then raise exception 'spot not found';end if;
 v_distance:=ST_Distance(ST_MakePoint(p_longitude,p_latitude)::geography,ST_MakePoint(v_spot.longitude,v_spot.latitude)::geography);
 if not(v_distance<=150) then raise exception 'too far from spot: % meters',round(v_distance)::integer;end if;
 if exists(select 1 from public.live_checkins where user_id=v_user_id and park_id=p_spot_id and created_at>=date_trunc('day',now())) then raise exception 'already checked in at this spot today';end if;
 insert into public.live_checkins(user_id,park_id,park_name,latitude,longitude,created_at) values(v_user_id,p_spot_id,v_spot.name,p_latitude,p_longitude,now()) returning id into v_checkin_id;
 insert into public.xp_reward_ledger(user_id,reward_key,source,xp_amount) values(v_user_id,'checkin:'||v_checkin_id::text,'checkin',25) on conflict(user_id,reward_key) do nothing;
 if found then perform public.increment_user_xp(v_user_id,25);v_rewarded:=true;end if;
 insert into public.park_visits(user_id,spot_id,park_id,session_start)
 values(v_user_id,p_spot_id,(select id from public.skateparks where id=p_spot_id),now());
 return jsonb_build_object('checkin_id',v_checkin_id,'distance_meters',round(v_distance)::integer,'xp_awarded',case when v_rewarded then 25 else 0 end,'spot_name',v_spot.name);
end; $function$;
revoke all on function public.increment_user_xp(uuid,integer),public.verified_live_check_in(uuid,double precision,double precision,text),public.verified_web_check_in(uuid,double precision,double precision) from public,anon,authenticated;
grant execute on function public.verified_live_check_in(uuid,double precision,double precision,text),public.verified_web_check_in(uuid,double precision,double precision) to authenticated;
