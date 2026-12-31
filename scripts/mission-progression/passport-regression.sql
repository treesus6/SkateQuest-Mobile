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
