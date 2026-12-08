-- Reconstructed from the live Supabase migration history.
-- Remote version 20261206145303 (name: fix_daily_quest_reward_ledger) was applied to production via the
-- Management API, so no local file existed for it and the Supabase
-- branching check failed ('Remote migration versions not found in
-- local migrations directory'). The SQL below is the exact recorded
-- statement from supabase_migrations.schema_migrations. Do not edit
-- the body: it must stay identical to what is live.

-- Preserve the deployed quest predicates and record XP before applying it.
begin;

CREATE OR REPLACE FUNCTION public.claim_daily_quest(p_quest_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_quest public.daily_quests%rowtype;
  v_progress integer := 0;
  v_required integer := 1;
  v_existing_status text;
  v_xp_awarded integer := 0;
begin
  if v_user_id is null then return jsonb_build_object('success',false,'error','Not authenticated'); end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_quest_id::text || ':' || current_date::text,0));

  select * into v_quest
  from public.daily_quests
  where id=p_quest_id and active=true and coalesce(frozen,false)=false;
  if not found then return jsonb_build_object('success',false,'error','Quest not found, inactive, or frozen'); end if;

  select status into v_existing_status
  from public.daily_quest_completions
  where user_id=v_user_id and quest_id=p_quest_id and date=current_date
  for update;
  if v_existing_status='approved' then return jsonb_build_object('success',false,'error','Quest already completed today'); end if;

  v_required := greatest(coalesce(v_quest.requirement_value,1),1);

  case v_quest.requirement_type
    when 'checkins' then
      select count(*)::int into v_progress
      from public.park_visits
      where user_id=v_user_id and session_start>=current_date and session_start<current_date+interval '1 day';

    when 'trick_count' then
      select count(*)::int into v_progress
      from public.challenge_completions cc
      where cc.user_id=v_user_id
        and cc.completed=true
        and cc.verified=true
        and cc.completed_at>=current_date
        and cc.completed_at<current_date+interval '1 day';

    when 'new_spot' then
      select count(*)::int into v_progress
      from public.park_visits pv
      where pv.user_id=v_user_id
        and pv.session_start>=current_date
        and pv.session_start<current_date+interval '1 day'
        and not exists (
          select 1 from public.park_visits older
          where older.user_id=v_user_id and older.park_id=pv.park_id and older.session_start<current_date
        );

    when 'challenge_complete' then
      select count(*)::int into v_progress
      from public.challenge_completions cc
      where cc.user_id=v_user_id
        and cc.completed=true
        and cc.verified=true
        and cc.completed_at>=current_date
        and cc.completed_at<current_date+interval '1 day';

    when 'spot_rating' then
      select count(*)::int into v_progress
      from (
        select 1
        from public.park_ratings
        where user_id = v_user_id
          and created_at >= current_date
          and created_at < current_date + interval '1 day'

        union all

        select 1
        from public.spot_ratings
        where user_id = v_user_id
          and updated_at >= current_date
          and updated_at < current_date + interval '1 day'

        union all

        select 1
        from public.spot_comments
        where user_id = v_user_id
          and created_at >= current_date
          and created_at < current_date + interval '1 day'
      ) as qualifying_activity;

    else
      return jsonb_build_object('success',false,'error','This quest type does not have a verified completion rule yet');
  end case;

  if v_progress < v_required then
    return jsonb_build_object('success',false,'error','Quest requirement not met yet','progress',v_progress,'required',v_required);
  end if;

  insert into public.daily_quest_completions(user_id,quest_id,date,proof_type,proof_note,status,reviewed_at)
  values(v_user_id,p_quest_id,current_date,'activity','Automatically verified from SkateQuest activity','approved',now())
  on conflict(user_id,quest_id,date) do update set status='approved',proof_type='activity',proof_note='Automatically verified from SkateQuest activity',reviewed_at=now();

  -- XP writes require a matching unapplied server-owned ledger entry.
  -- The per-user/quest/day lock and unique reward key prevent double awards.
  if coalesce(v_quest.xp_reward, 0) > 0 then
    insert into public.xp_reward_ledger (user_id, reward_key, source, xp_amount)
    values (
      v_user_id, 'daily_quest:' || p_quest_id::text || ':' || current_date::text,
      'daily_quest', v_quest.xp_reward
    )
    on conflict (user_id, reward_key) do nothing
    returning xp_amount into v_xp_awarded;

    if found then
      perform public.increment_user_xp(v_user_id, v_xp_awarded);
    end if;
  end if;
  return jsonb_build_object('success',true,'xp_awarded',coalesce(v_xp_awarded,0),'progress',v_progress,'required',v_required);
end;
$function$;
revoke all on function public.claim_daily_quest(uuid) from public, anon;
grant execute on function public.claim_daily_quest(uuid) to authenticated;

commit;
