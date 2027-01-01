-- Disable the client flag before removing v2.
begin;
drop function public.submit_skate_game_turn_v2(uuid,text,boolean,integer,text,uuid);
drop index public.skate_games_active_pair_once;
commit;
