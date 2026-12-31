-- Execute only with a disposable fixture. Any failed assertion aborts the test.
DO $$ BEGIN
 assert not has_function_privilege('anon','public.get_mission_progression()','EXECUTE');
 assert not has_function_privilege('anon','public.claim_progression_mission(uuid)','EXECUTE');
 assert not has_table_privilege('authenticated','private.progression_assignments','INSERT');
 assert not has_table_privilege('authenticated','private.progression_assignments','UPDATE');
END $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$ DECLARE b jsonb; b2 jsonb; id uuid; result jsonb; BEGIN
 b:=public.get_mission_progression();b2:=public.get_mission_progression();
 assert jsonb_array_length(b->'daily')=4, b::text;
 assert jsonb_array_length(b->'weekly')=3;
 assert jsonb_array_length(b->'bonus')=0;
 assert b=b2, 'Repeated board loads must be stable';
 id:=(b->'daily'->0->>'id')::uuid;
 result:=public.claim_progression_mission(id);
 assert not (result->>'success')::boolean, 'No XP before evidence';
END $$;
-- User 2 evidence is never user 1 progress.
insert into skate_activity_sessions(user_id,spot_id,started_at,ended_at,active_seconds,status) values ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000009',date_trunc('day',now())+interval '1 minute',date_trunc('day',now())+interval '2 minutes',3600,'completed');
DO $$ DECLARE b jsonb; BEGIN
 b:=public.get_mission_progression();
 assert not exists(select 1 from jsonb_array_elements(b->'daily') q where (q->>'progress')::int<>0), 'Other user evidence leaked';
END $$;
-- Test server-derived progress using three legitimate, distinct completed sessions at three mapped spots.
insert into skate_activity_sessions(user_id,spot_id,started_at,ended_at,active_seconds,status)
select '00000000-0000-0000-0000-000000000001', ('00000000-0000-0000-0000-00000000000'||i)::uuid, (now() at time zone 'UTC')::date::timestamp at time zone 'UTC', now()-interval '1 second',7200,'completed' from generate_series(3,5) i;
DO $$ DECLARE b jsonb; m jsonb; result jsonb; n int:=0; x int:=0; BEGIN
 b:=public.get_mission_progression();
 for m in select value from jsonb_array_elements(b->'daily') loop
  if (m->>'progress')::int >= (m->>'target')::int then
   result:=public.claim_progression_mission((m->>'id')::uuid);
   assert (result->>'success')::boolean, result::text;
   n:=n+1; x:=x+(result->>'xp_awarded')::int;
   result:=public.claim_progression_mission((m->>'id')::uuid);
   assert (result->>'xp_awarded')::int=0, 'Duplicate claim awarded XP';
  end if;
 end loop;
 assert n=3, 'Three daily session/exploration objectives should be claimable';
 b:=public.get_mission_progression();
 assert jsonb_array_length(b->'bonus')=2, 'Bonus must unlock after three claims';
 assert not exists(select 1 from jsonb_array_elements(b->'bonus') q where (q->>'progress')::int<>0), 'Bonus counted activity from before unlock';
 assert (select xp from profiles where id=auth.uid())=x;
 assert (select count(*) from xp_reward_ledger where user_id=auth.uid() and source='mission_progression')=3;
 assert (b->>'streak')::int=1;
END $$;
DO $$ DECLARE foreign_id uuid; b jsonb; r jsonb; BEGIN
 select id into foreign_id from private.progression_assignments where user_id=auth.uid() limit 1;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
 b:=public.get_mission_progression();
 assert jsonb_array_length(b->'daily')=4;
 assert not exists(select 1 from jsonb_array_elements(b->'daily') q where q->>'id'=foreign_id::text);
 r:=public.claim_progression_mission(foreign_id);
 assert not (r->>'success')::boolean, 'Cross-account claim accepted';
END $$;
