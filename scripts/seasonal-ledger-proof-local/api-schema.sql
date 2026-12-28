create schema if not exists private;
create table public.profiles(id uuid primary key, xp integer default 0, level integer default 1, updated_at timestamptz default now(), is_public boolean default true);
create table public.xp_reward_ledger(id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles(id) on delete cascade, reward_key text not null, source text not null, xp_amount integer not null check(xp_amount>0 and xp_amount<=500),created_at timestamptz not null default now(),applied_at timestamptz,unique(user_id,reward_key));
alter table xp_reward_ledger enable row level security;

alter table profiles enable row level security;
create policy "Profiles insert" on profiles for insert to authenticated with check ((select auth.uid())=id);
create policy "Public profiles are viewable by everyone" on profiles for select to public using (is_public=true or (select auth.uid())=id);
create policy "Users can update own profile" on profiles for update to public using ((select auth.uid())=id);
create policy users_view_own_xp_rewards on xp_reward_ledger for select to authenticated using(user_id=(select auth.uid()));
grant select,insert,update on profiles to authenticated;
grant select on xp_reward_ledger to authenticated;
grant all on profiles,xp_reward_ledger to service_role;
CREATE OR REPLACE FUNCTION public.guard_profile_progression_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_user not in ('postgres', 'service_role', 'supabase_admin') then
    if tg_op = 'INSERT' then
      new.xp := 0;
      new.level := 1;
    elsif tg_op = 'UPDATE' then
      if new.xp is distinct from old.xp or new.level is distinct from old.level then
        raise exception 'XP and level are server-managed and cannot be edited directly';
      end if;
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.enforce_ledgered_profile_xp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op='UPDATE'
     and coalesce(new.xp,0) > coalesce(old.xp,0)
     and auth.uid() is not null
     and coalesce(current_setting('skatequest.allow_xp_increase', true),'') <> '1' then
    raise exception 'XP increases must be applied through the reward ledger';
  end if;
  return new;
end;
$function$
;
create trigger trg_guard_profile_progression_fields before insert or update on profiles for each row execute function guard_profile_progression_fields();
create trigger trg_enforce_ledgered_profile_xp before update of xp on profiles for each row execute function private.enforce_ledgered_profile_xp();
create table seasonal_events(id uuid primary key default gen_random_uuid(),name text not null,description text,start_date timestamptz,end_date timestamptz,rewards jsonb default '{}',created_at timestamptz default now());
create table seasonal_reward_claims(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,event_id uuid not null references seasonal_events(id) on delete cascade,claim_date date not null default current_date,day_number integer not null check(day_number between 1 and 366),xp_awarded integer not null check(xp_awarded>=0),created_at timestamptz not null default now(),unique(user_id,event_id,claim_date));
alter table seasonal_events enable row level security;
alter table seasonal_reward_claims enable row level security;
grant select,insert,update,delete on seasonal_events,seasonal_reward_claims to authenticated,anon;
create policy anyone_can_view_seasonal_events on seasonal_events for select to authenticated using(true);
create policy "Users view own seasonal claims" on seasonal_reward_claims for select to authenticated using((select auth.uid())=user_id);
grant all on seasonal_events,seasonal_reward_claims to service_role;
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

CREATE OR REPLACE FUNCTION public.claim_seasonal_reward(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_event public.seasonal_events%rowtype;
  v_day integer;
  v_xp integer;
  v_claim uuid;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select * into v_event from public.seasonal_events where id=p_event_id and now() between start_date and end_date;
  if not found then return jsonb_build_object('error','inactive event'); end if;
  v_day := greatest(1,floor(extract(epoch from (now()-v_event.start_date))/86400)::integer+1);
  v_xp := greatest(0,round(v_day*25*coalesce((v_event.rewards->>'xp_multiplier')::numeric,1))::integer);
  insert into public.seasonal_reward_claims(user_id,event_id,claim_date,day_number,xp_awarded)
  values(v_user,p_event_id,current_date,v_day,v_xp)
  on conflict(user_id,event_id,claim_date) do nothing returning id into v_claim;
  if v_claim is null then return jsonb_build_object('claimed',false,'day_number',v_day); end if;
  if v_xp > 0 then perform public.increment_user_xp(v_user,v_xp); end if;
  return jsonb_build_object('claimed',true,'day_number',v_day,'xp_awarded',v_xp);
end;
$function$;

CREATE OR REPLACE FUNCTION private.award_ledgered_xp(p_user_id uuid, p_reward_key text, p_source text, p_amount integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_remaining integer := greatest(coalesce(p_amount,0),0);
  v_chunk integer;
  v_index integer := 1;
  v_inserted boolean;
  v_awarded integer := 0;
begin
  if p_user_id is null or p_reward_key is null or btrim(p_reward_key)='' or v_remaining<=0 then
    return 0;
  end if;

  while v_remaining>0 loop
    v_chunk:=least(500,v_remaining);
    insert into public.xp_reward_ledger(user_id,reward_key,source,xp_amount)
    values(
      p_user_id,
      case when p_amount>500 then p_reward_key||':'||v_index::text else p_reward_key end,
      p_source,
      v_chunk
    )
    on conflict(user_id,reward_key) do nothing;
    get diagnostics v_inserted=row_count;
    if v_inserted then
      perform public.increment_user_xp(p_user_id,v_chunk);
      v_awarded:=v_awarded+v_chunk;
    end if;
    v_remaining:=v_remaining-v_chunk;
    v_index:=v_index+1;
  end loop;

  return v_awarded;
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

revoke execute on function claim_seasonal_reward(uuid),increment_user_xp(uuid,integer),private.award_ledgered_xp(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function claim_seasonal_reward(uuid) to authenticated;
notify pgrst,'reload schema';
