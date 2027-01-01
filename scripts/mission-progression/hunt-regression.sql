-- Virtual marker is an owner-scoped, short-lived nonce; discovery never awards XP.
DO $$ declare h uuid; marker jsonb; discovered jsonb; saved uuid; second jsonb; token uuid; begin
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 assert jsonb_array_length(public.list_virtual_spot_hunts())=1;
 h:=(public.list_virtual_spot_hunts()->0->>'id')::uuid;
 assert public.list_virtual_spot_hunts()->0->>'park_name' is null, 'Clue reveals exact park before discovery';
 begin
  perform public.request_virtual_hunt_marker(h,45.0,-122.0,10); raise exception 'Far location accepted';
 exception when others then assert sqlerrm='Move closer to the public skatepark marker'; end;
 begin
  perform public.request_virtual_hunt_marker(h,45.6031142,-122.7604865,500);raise exception 'Bad accuracy accepted';
 exception when others then assert sqlerrm='A fresh accurate location is required'; end;
 marker:=public.request_virtual_hunt_marker(h,45.6031142,-122.7604865,10);
 token:=(marker->>'token')::uuid;
 -- Expiry and reissuing a marker both invalidate the old token.
 update private.hunt_markers set expires_at=now() where hunt_id=h and user_id=auth.uid();
 begin
  perform public.redeem_virtual_hunt_marker(token,45.6031142,-122.7604865,10,'starter');raise exception 'Expired marker accepted';
 exception when others then assert sqlerrm='Marker is invalid or expired';end;
 marker:=public.request_virtual_hunt_marker(h,45.6031142,-122.7604865,10);
 token:=(marker->>'token')::uuid;
 marker:=public.request_virtual_hunt_marker(h,45.6031142,-122.7604865,10);
 begin
  perform public.redeem_virtual_hunt_marker(token,45.6031142,-122.7604865,10,'starter');raise exception 'Replaced marker accepted';
 exception when others then assert sqlerrm='Marker is invalid or expired';end;
 token:=(marker->>'token')::uuid;
 -- The map record can change after a marker is issued. Recheck the curated park.
 update public.skate_spots set latitude=45.7 where id=(select spot_id from private.virtual_spot_hunts where id=h);
 assert jsonb_array_length(public.list_virtual_spot_hunts())=0, 'Moved park still listed';
 begin
  perform public.redeem_virtual_hunt_marker(token,45.6031142,-122.7604865,10,'starter');raise exception 'Moved park accepted';
 exception when others then assert sqlerrm='This public skatepark hunt is not available';end;
 update public.skate_spots set latitude=45.6031142,name='Different Park' where id=(select spot_id from private.virtual_spot_hunts where id=h);
 assert jsonb_array_length(public.list_virtual_spot_hunts())=0, 'Renamed park still listed';
 update public.skate_spots set name='Pier Park Skate Park' where id=(select spot_id from private.virtual_spot_hunts where id=h);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
 begin
  perform public.redeem_virtual_hunt_marker(token,45.6031142,-122.7604865,10,'starter');raise exception 'Other user redeemed token';
 exception when others then assert sqlerrm='Marker is invalid or expired';end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 discovered:=public.redeem_virtual_hunt_marker(token,45.6031142,-122.7604865,10,'advanced');
 saved:=(discovered->>'challenge_id')::uuid;
 second:=public.redeem_virtual_hunt_marker(token,45.6031142,-122.7604865,10,'starter');
 assert second->>'challenge_id'=saved::text;
 assert (select count(*) from private.hunt_discoveries where user_id=auth.uid())=1;
 assert (select count(*) from public.challenges where id=saved and challenger_id=auth.uid() and challenge_type='SPOT_SPECIFIC' and status='pending' and trick='Ollie + Manual line')=1;
 assert public.list_virtual_spot_hunts()->0->>'park_name'='Pier Park Skate Park';
 assert not (public.list_virtual_spot_hunts()->0->>'completed')::boolean;
 assert not exists(select 1 from public.xp_reward_ledger where source='virtual_spot_hunt');
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
 assert public.list_virtual_spot_hunts()->0->>'challenge_id' is null;
 assert not has_function_privilege('anon','public.request_virtual_hunt_marker(uuid,double precision,double precision,double precision)','EXECUTE');
 assert not has_table_privilege('authenticated','private.hunt_discoveries','INSERT');
end $$;
-- Exercise actual restrictive policy with authenticated role, not owner bypass.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$ begin
 assert not exists(select 1 from public.challenges where template_key like 'virtual_hunt:%'), 'Unsubmitted discovery location leaked to another user';
 assert jsonb_array_length(public.list_virtual_spot_hunts())=1;
 begin perform 1 from private.hunt_discoveries;raise exception 'Private discovery read allowed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$ begin assert exists(select 1 from public.challenges where template_key like 'virtual_hunt:%'),'Owner cannot read personal unlocked challenge'; end $$;
reset role;
