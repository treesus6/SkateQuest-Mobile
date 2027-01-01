-- Existing submit proof RPC targets auth.uid(), but targeted challenge creator
-- and issuer still point to legacy public.users. Live preflight Dec 31: 19/19
-- profiles lacked that legacy row; no existing orphaned challenger/issuer IDs
-- against auth.users. Keep constraint names and deletion behavior; no backfills
-- or synthetic account copies. Fail transaction if a new incompatible row exists.
begin;
alter table public.challenges drop constraint challenges_challenger_id_fkey;
alter table public.challenges add constraint challenges_challenger_id_fkey foreign key(challenger_id) references auth.users(id) on delete cascade not valid;
alter table public.challenges validate constraint challenges_challenger_id_fkey;
alter table public.challenges drop constraint challenges_issued_by_user_id_fkey;
alter table public.challenges add constraint challenges_issued_by_user_id_fkey foreign key(issued_by_user_id) references auth.users(id) on delete set null not valid;
alter table public.challenges validate constraint challenges_issued_by_user_id_fkey;
commit;
