create table seasonal_events(id uuid primary key default gen_random_uuid(),name text not null,description text,start_date timestamptz,end_date timestamptz,rewards jsonb default '{}',created_at timestamptz default now());
create table seasonal_reward_claims(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,event_id uuid not null references seasonal_events(id) on delete cascade,claim_date date not null default current_date,day_number integer not null check(day_number between 1 and 366),xp_awarded integer not null check(xp_awarded>=0),created_at timestamptz not null default now(),unique(user_id,event_id,claim_date));
alter table seasonal_events enable row level security;
alter table seasonal_reward_claims enable row level security;
grant select,insert,update,delete on seasonal_events,seasonal_reward_claims to authenticated,anon;
create policy anyone_can_view_seasonal_events on seasonal_events for select to authenticated using(true);
create policy "Users view own seasonal claims" on seasonal_reward_claims for select to authenticated using((select auth.uid())=user_id);
grant all on seasonal_events,seasonal_reward_claims to service_role;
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


revoke execute on function claim_seasonal_reward(uuid) from public,anon,authenticated;
grant execute on function claim_seasonal_reward(uuid) to authenticated;
notify pgrst,'reload schema';
