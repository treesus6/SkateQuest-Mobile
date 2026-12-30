-- REVIEW ONLY. Do not run against production without migration approval.
-- Preserve active window, reward calculation, date key, existing claim uniqueness and RPC contract.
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
  v_awarded integer;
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
  if v_xp > 0 then
    v_awarded := private.award_ledgered_xp(
      v_user, 'seasonal:'||p_event_id::text||':'||current_date::text,
      'seasonal_reward', v_xp
    );
    if v_awarded <> v_xp then
      raise exception 'Seasonal reward ledger does not match the claim';
    end if;
    -- The shared helper selects pending ledger entries by amount, not reward key.
    -- Fail the transaction unless every exact seasonal chunk was actually applied.
    -- Never silently consume an unrelated pending reward.
    if exists (
      select 1
      from generate_series(1, (v_xp - 1) / 500 + 1) as chunk(n)
      where not exists (
        select 1
        from public.xp_reward_ledger l
        where l.user_id = v_user
          and l.reward_key = 'seasonal:'||p_event_id::text||':'||current_date::text||
            case when v_xp > 500 then ':'||chunk.n::text else '' end
          and l.source = 'seasonal_reward'
          and l.xp_amount = least(500, v_xp - (chunk.n - 1) * 500)
          and l.applied_at is not null
      )
    ) then
      raise exception 'Seasonal reward ledger does not match the claim';
    end if;
  end if;
  return jsonb_build_object('claimed',true,'day_number',v_day,'xp_awarded',v_xp);
end;
$function$;
