-- Match live battle RPC permissions in disposable DB only.
revoke execute on function public.create_crew_battle(uuid,uuid,text,integer,uuid),public.vote_crew_battle(uuid,text) from public,anon;
grant execute on function public.create_crew_battle(uuid,uuid,text,integer,uuid),public.vote_crew_battle(uuid,text) to authenticated,service_role;
revoke execute on function private.finalize_crew_battles() from public,anon,authenticated;
grant execute on function private.finalize_crew_battles() to service_role;
notify pgrst,'reload schema';
