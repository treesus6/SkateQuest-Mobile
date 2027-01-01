-- REVIEW ONLY: validate dependencies and get explicit database approval before deployment.
-- Existing RPCs identify actors by auth.uid(), not the legacy public.users table.
-- Keep FK names and deletion semantics, fail atomically if any existing row is incompatible.
begin;
alter table public.crew_battles
  drop constraint crew_battles_created_by_fkey,
  add constraint crew_battles_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.crew_battle_votes
  drop constraint crew_battle_votes_user_id_fkey,
  add constraint crew_battle_votes_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
commit;
