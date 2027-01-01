DO $$ declare r jsonb; other jsonb; y int:=extract(year from now() at time zone 'UTC')::int; begin
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 r:=public.get_skate_passport_recap(y);
 assert (r->>'sessions')::int=3,r::text;
 assert (r->>'active_minutes')::int=360;
 assert (r->>'mapped_spots')::int=3;
 assert (r->>'hunt_stamps')::int=1;
 assert (r->>'hunt_proofs')::int=0;
 assert jsonb_array_length(r->'top_spots')=3;
 assert jsonb_array_length(r->'months')=12;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
 other:=public.get_skate_passport_recap(y);
 assert (other->>'sessions')::int=1;
 assert (other->>'hunt_stamps')::int=0;
 assert not has_function_privilege('anon','public.get_skate_passport_recap(integer)','EXECUTE');
end $$;

-- Only completed activity as of the recap request belongs in the current year.
begin;
DO $$
declare
 own uuid:='00000000-0000-0000-0000-000000000001';
 y int:=extract(year from now() at time zone 'UTC')::int;
 before_activity jsonb;
 after_activity jsonb;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 before_activity:=public.get_skate_passport_recap(y);
 insert into public.crew_battle_votes(battle_id,user_id,created_at)
 values(gen_random_uuid(),own,now()),(gen_random_uuid(),own,now()+interval '1 second');
 insert into public.crew_territory_claims(spot_id,user_id,created_at)
 values(gen_random_uuid(),own,now()),(gen_random_uuid(),own,now()+interval '1 second');
 after_activity:=public.get_skate_passport_recap(y);
 assert (after_activity->>'crew_battle_votes')::int=(before_activity->>'crew_battle_votes')::int+1,'Future vote counted';
 assert (after_activity->>'crew_territory_spots')::int=(before_activity->>'crew_territory_spots')::int+1,'Future territory counted';
end $$;
rollback;

-- Current UTC week counts only completed, owned sessions. Location is optional.
begin;
do $$
declare
 u uuid:='00000000-0000-0000-0000-000000000001';
 y int:=extract(year from now() at time zone 'UTC');
 r jsonb;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 delete from public.skate_activity_sessions where user_id=u;
 insert into public.skate_activity_sessions(user_id,started_at,ended_at,active_seconds,status,trick_count)
 values (u,now()-interval '2 hours',now(),125,'completed',3),
        (u,now()-interval '1 hour',null,600,'active',1),
        (u,now(),now()+interval '1 hour',3600,'completed',2),
        (u,now()-interval '9 days',now()-interval '8 days',300,'completed',1);
 r:=public.get_skate_passport_recap(y);
 assert r->'week' is not null and (r#>>'{week,sessions}')::int=1, 'Weekly session count';
 assert (r#>>'{week,active_minutes}')::int=2,'Use server active seconds, not wall time';
 assert (r#>>'{week,trick_logs}')::int=3;
 assert (r#>>'{week,mapped_spots}')::int=0;
 assert public.get_skate_passport_recap(y-1)->'week'='null'::jsonb;
end $$;
rollback;
