create schema if not exists private;
create table public.profiles(id uuid primary key, xp integer default 0, level integer default 1, updated_at timestamptz default now(), is_public boolean default true);
create table public.referrals(id uuid primary key default gen_random_uuid(), referrer_id uuid references profiles(id) on delete cascade, referred_id uuid references profiles(id) on delete cascade, code text unique, claimed boolean default false, created_at timestamptz default now());
create table public.xp_reward_ledger(id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles(id) on delete cascade, reward_key text not null, source text not null, xp_amount integer not null check(xp_amount>0 and xp_amount<=500),created_at timestamptz not null default now(),applied_at timestamptz,unique(user_id,reward_key));
alter table referrals enable row level security;
alter table xp_reward_ledger enable row level security;
grant select,insert,update,delete on referrals to authenticated,anon;
create policy users_see_own_referrals on referrals for all to authenticated using (referrer_id=(select auth.uid()) or referred_id=(select auth.uid()));

alter table profiles enable row level security;
create policy "Profiles insert" on profiles for insert to authenticated with check ((select auth.uid())=id);
create policy "Public profiles are viewable by everyone" on profiles for select to public using (is_public=true or (select auth.uid())=id);
create policy "Users can update own profile" on profiles for update to public using ((select auth.uid())=id);
create policy users_view_own_xp_rewards on xp_reward_ledger for select to authenticated using(user_id=(select auth.uid()));
grant select,insert,update on profiles to authenticated;
grant select on xp_reward_ledger to authenticated;
grant all on profiles,referrals,xp_reward_ledger to service_role;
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

CREATE OR REPLACE FUNCTION public.apply_referral_code(p_code text, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_referral public.referrals%rowtype;
begin
  if auth.uid() is distinct from p_user_id then
    return jsonb_build_object('success',false,'error','Not authorized');
  end if;
  select * into v_referral from public.referrals where code=p_code and claimed=false for update;
  if not found then return jsonb_build_object('success',false,'error','Invalid or already claimed code'); end if;
  if v_referral.referrer_id = p_user_id then
    return jsonb_build_object('success',false,'error','You cannot use your own referral code');
  end if;
  update public.referrals set claimed=true,referred_id=p_user_id where id=v_referral.id and claimed=false;
  perform public.increment_user_xp(v_referral.referrer_id,500);
  perform public.increment_user_xp(p_user_id,250);
  return jsonb_build_object('success',true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_referral_stats(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  total_referrals integer;
  claimed_referrals integer;
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE claimed = true)
  INTO total_referrals, claimed_referrals
  FROM public.referrals WHERE referrer_id = p_user_id;
  RETURN jsonb_build_object('total', total_referrals, 'claimed', claimed_referrals);
END;
$function$;
revoke execute on function apply_referral_code(text,uuid),get_referral_stats(uuid),increment_user_xp(uuid,integer),private.award_ledgered_xp(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function apply_referral_code(text,uuid),get_referral_stats(uuid) to authenticated;
notify pgrst,'reload schema';
