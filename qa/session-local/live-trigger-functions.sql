CREATE OR REPLACE FUNCTION public.update_is_minor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.birthdate IS NOT NULL THEN
    NEW.is_minor := (EXTRACT(YEAR FROM AGE(NEW.birthdate)) < 18);
  END IF;
  RETURN NEW;
END;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.guard_protected_profile_stats()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_user in ('anon','authenticated') then
    if new.xp is distinct from old.xp
      or new.level is distinct from old.level
      or new.parks_visited is distinct from old.parks_visited
      or new.challenges_completed is distinct from old.challenges_completed
      or new.tricks_landed is distinct from old.tricks_landed
      or new.total_sessions is distinct from old.total_sessions
      or new.unlocked_tricks is distinct from old.unlocked_tricks
      or new.completed_challenges is distinct from old.completed_challenges
      or new.battle_pass_level is distinct from old.battle_pass_level
      or new.battle_pass_xp is distinct from old.battle_pass_xp
      or new.charity_points is distinct from old.charity_points
      or new.total_hours_skated is distinct from old.total_hours_skated
      or new.current_streak is distinct from old.current_streak
      or new.longest_streak is distinct from old.longest_streak
      or new.last_active_date is distinct from old.last_active_date
      or new.daily_streak is distinct from old.daily_streak
      or new.last_daily_challenge is distinct from old.last_daily_challenge
      or new.account_verified is distinct from old.account_verified
      or new.is_minor is distinct from old.is_minor
      or new.parental_consent_given is distinct from old.parental_consent_given
    then
      raise exception 'Protected profile stats must be changed through verified server actions';
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sanitize_client_activity_feed_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_type text; v_caption text; v_trick_name text;
begin
  if current_user in ('authenticated','anon') then
    if auth.uid() is null then raise exception 'authentication required'; end if;
    if new.media_id is null then raise exception 'client feed posts require owned media'; end if;
    select m.type,m.caption,m.trick_name into v_type,v_caption,v_trick_name from public.media m where m.id=new.media_id and m.user_id=auth.uid();
    if not found then raise exception 'owned media not found'; end if;
    new.user_id:=auth.uid();
    new.activity_type:='media_uploaded';
    new.xp_earned:=0;
    new.title:=case when v_trick_name is not null and btrim(v_trick_name)<>'' then 'Posted a '||btrim(v_trick_name)||' clip' when v_type='video' then 'Posted a skate video' when v_type='photo' then 'Posted a skate photo' else 'Posted skate media' end;
    new.description:=nullif(btrim(coalesce(v_caption,'')),'');
  end if;
  return new;
end; $function$;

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
$function$;
