-- Use exact repository proof submit and judge functions, not a mocked approval.
DO $$ declare challenge uuid; sub uuid; r jsonb; i int; before_xp int; own uuid:='00000000-0000-0000-0000-000000000001';other uuid:='00000000-0000-0000-0000-000000000002'; begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 select challenge_id into challenge from private.hunt_discoveries where user_id=own;
 select xp into before_xp from public.profiles where id=own;
 perform set_config('request.jwt.claim.sub',other::text,true);
 begin
  perform public.submit_challenge_proof(challenge,'20000000-0000-0000-0000-000000000002');raise exception 'Cross-account proof accepted';
 exception when others then assert sqlerrm='this challenge belongs to another skater';end;
 perform set_config('request.jwt.claim.sub',own::text,true);
 r:=public.submit_challenge_proof(challenge,'20000000-0000-0000-0000-000000000001');
 sub:=(r->>'submission_id')::uuid;
 assert r->>'status'='PENDING';
 assert not (public.list_virtual_spot_hunts()->0->>'completed')::boolean, 'Pending proof completed hunt';
 for i in 1..3 loop
  perform set_config('request.jwt.claim.sub',('10000000-0000-0000-0000-'||lpad(i::text,12,'0')),true);
  r:=public.judge_challenge_submission(sub,'BAIL');
 end loop;
 assert r->>'status'='REJECTED';
 assert (select xp from public.profiles where id=own)=before_xp;
 perform set_config('request.jwt.claim.sub',own::text,true);
 r:=public.submit_challenge_proof(challenge,'20000000-0000-0000-0000-000000000001');
 assert r->>'submission_id'=sub::text;
 for i in 1..10 loop
  perform set_config('request.jwt.claim.sub',('10000000-0000-0000-0000-'||lpad(i::text,12,'0')),true);
  r:=public.judge_challenge_submission(sub,'STOMPED');
 end loop;
 assert r->>'status'='APPROVED';
 assert (r->>'challenge_reward')::int=125;
 perform set_config('request.jwt.claim.sub',own::text,true);
 assert (select xp from public.profiles where id=own)=before_xp+125;
 assert (public.list_virtual_spot_hunts()->0->>'completed')::boolean;
 assert (public.get_skate_passport_recap(extract(year from now() at time zone 'UTC')::int)->>'hunt_proofs')::int=1;
 assert (public.get_skate_passport_recap(extract(year from now() at time zone 'UTC')::int)->>'verified_proofs')::int=1;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$ begin assert exists(select 1 from public.challenges where template_key like 'virtual_hunt:%'),'Community cannot read judging criteria after proof upload';end $$;
reset role;
