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
