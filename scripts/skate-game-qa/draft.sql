-- Review existing active pairs and indexes before promotion. Duplicates abort
-- this transaction without choosing a winner or deleting history.
begin;
create unique index skate_games_active_pair_once on public.skate_games
 (least(challenger_id,opponent_id), greatest(challenger_id,opponent_id))
 where status='active';

create function public.submit_skate_game_turn_v2(
 p_game_id uuid,p_trick_name text,p_landed boolean,p_expected_turn integer,
 p_expected_phase text,p_media_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare g public.skate_games%rowtype;
begin
 select * into g from public.skate_games
 where id=p_game_id and auth.uid() in (challenger_id,opponent_id) for update;
 if not found then raise exception 'Game unavailable'; end if;
 if p_landed is null then raise exception 'Turn outcome required'; end if;
 if g.status is distinct from 'active' or g.turn_phase is distinct from p_expected_phase
    or (g.turn_phase='match' and g.current_trick_name is distinct from p_trick_name)
    or p_expected_turn is distinct from (
      select coalesce(max(turn_number),0)+1 from public.skate_game_turns where game_id=g.id
    ) then
    raise exception 'Turn changed. Refresh the game.';
 end if;
 return public.submit_skate_game_turn(p_game_id,p_trick_name,p_landed,p_media_id);
end;
$$;
revoke all on function public.submit_skate_game_turn_v2(uuid,text,boolean,integer,text,uuid) from public,anon;
grant execute on function public.submit_skate_game_turn_v2(uuid,text,boolean,integer,text,uuid) to authenticated,service_role;
commit;
