-- Private yearly recap from existing server-owned activity and proof rows.
-- Does not replace or alter existing U.S. state passport stamps.
begin;
create or replace function public.get_skate_passport_recap(p_year integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); year_now int:=extract(year from now() at time zone 'UTC')::int; start_at timestamptz; end_at timestamptz; result jsonb;
begin
 if u is null then raise exception 'Authentication required'; end if;
 if p_year is null or p_year<year_now-10 or p_year>year_now then raise exception 'Invalid recap year'; end if;
 start_at:=make_date(p_year,1,1)::timestamp at time zone 'UTC';end_at:=make_date(p_year+1,1,1)::timestamp at time zone 'UTC';
 with own_sessions as (
  select s.id,s.spot_id,s.ended_at,s.active_seconds from public.skate_activity_sessions s
  where s.user_id=u and s.status='completed' and s.active_seconds>0 and s.ended_at>=start_at and s.ended_at<end_at and s.ended_at<=now()
 ), proof as (
  select cs.video_url,lower(btrim(c.trick)) trick from public.challenge_completions cc join public.challenges c on c.id=cc.challenge_id
  join public.challenge_submissions cs on cs.challenge_id=cc.challenge_id and cs.user_id=cc.user_id
  where cc.user_id=u and cc.completed and cc.verified and upper(cs.status)='APPROVED' and cc.completed_at>=start_at and cc.completed_at<end_at and cc.completed_at<=now()
  union all
  select bs.video_url,lower(btrim(bs.trick_name)) from public.bingo_cell_submissions bs where bs.user_id=u and upper(bs.status)='APPROVED' and bs.reviewed_at>=start_at and bs.reviewed_at<end_at and bs.reviewed_at<=now()
 ), distinct_proof as (select video_url,min(trick) trick from proof where nullif(btrim(video_url),'') is not null and trick not in ('','any','trick') group by video_url),
 spot_counts as (select p.id,p.name,count(*)::int sessions,floor(sum(s.active_seconds)::numeric/60)::int active_minutes from own_sessions s join public.skate_spots p on p.id=s.spot_id group by p.id,p.name),
 top_spots as (select * from spot_counts order by active_minutes desc,id limit 5),
 monthly as (select m.n as month_no,coalesce((select count(*) from own_sessions s where extract(month from s.ended_at at time zone 'UTC')=m.n),0)::int sessions,
  coalesce((select floor(sum(s.active_seconds)::numeric/60) from own_sessions s where extract(month from s.ended_at at time zone 'UTC')=m.n),0)::int active_minutes from generate_series(1,12) m(n)),
 discoveries as (select d.* from private.hunt_discoveries d where d.user_id=u and d.discovered_at>=start_at and d.discovered_at<end_at and d.discovered_at<=now())
 select jsonb_build_object('year',p_year,'sessions',(select count(*) from own_sessions),'active_minutes',(select coalesce(floor(sum(active_seconds)::numeric/60),0) from own_sessions),
 -- Anchor to Monday UTC even when a week spans two calendar years.
 'week',case when p_year=year_now then (
   select jsonb_build_object(
     'sessions',count(*),
     'active_minutes',coalesce(floor(sum(s.active_seconds)::numeric/60),0),
     'trick_logs',coalesce(sum(s.trick_count),0),
     'mapped_spots',count(distinct s.spot_id)
   )
   from public.skate_activity_sessions s
   where s.user_id=u and s.status='completed' and s.active_seconds>0
     and s.ended_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC'
     and s.ended_at<=now()
 ) end,
 'mapped_spots',(select count(*) from spot_counts),'verified_proofs',(select count(*) from distinct_proof),'distinct_tricks',(select count(distinct k) from distinct_proof dp cross join lateral private.canonical_proof_tricks(dp.trick) k),
 'crew_battle_votes',(select count(distinct battle_id) from public.crew_battle_votes where user_id=u and created_at>=start_at and created_at<end_at and created_at<=now()),
 'crew_territory_spots',(select count(distinct spot_id) from public.crew_territory_claims where user_id=u and created_at>=start_at and created_at<end_at and created_at<=now()),
 'hunt_stamps',(select count(*) from discoveries),'hunt_proofs',(select count(*) from private.hunt_discoveries d where d.user_id=u and exists(select 1 from public.challenge_completions cc where cc.user_id=u and cc.challenge_id=d.challenge_id and cc.completed and cc.verified and cc.completed_at>=start_at and cc.completed_at<end_at and cc.completed_at<=now())),
 'top_spots',(select coalesce(jsonb_agg(to_jsonb(t) order by active_minutes desc,id),'[]') from top_spots t),
 'months',(select jsonb_agg(jsonb_build_object('month',m.month_no,'sessions',m.sessions,'active_minutes',m.active_minutes) order by m.month_no) from monthly m)) into result;
 return result;
end; $$;
revoke all on function public.get_skate_passport_recap(integer) from public,anon;
grant execute on function public.get_skate_passport_recap(integer) to authenticated;
commit;
