DO $$ declare b jsonb; selected uuid; result jsonb; other jsonb; u uuid:='00000000-0000-0000-0000-000000000001';v uuid:='00000000-0000-0000-0000-000000000002'; begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 b:=public.list_rotating_proof_challenges();
 assert jsonb_array_length(b)=3;
 assert b=public.list_rotating_proof_challenges();
 selected:=(b->0->>'id')::uuid;
 result:=public.start_rotating_proof_challenge(selected);
 assert result->>'challenge_id'=(public.start_rotating_proof_challenge(selected)->>'challenge_id');
 assert (select count(*) from public.challenges where id=(result->>'challenge_id')::uuid and challenger_id=u and status='pending')=1;
 perform set_config('request.jwt.claim.sub',v::text,true);
 other:=public.list_rotating_proof_challenges();
 assert not exists(select 1 from jsonb_array_elements(other) q where q->>'id'=selected::text);
 begin
  perform public.start_rotating_proof_challenge(selected); raise exception 'Cross-account skill start accepted';
 exception when others then assert sqlerrm='Challenge choice is not available';end;
 assert not has_function_privilege('anon','public.start_rotating_proof_challenge(uuid)','EXECUTE');
end $$;
