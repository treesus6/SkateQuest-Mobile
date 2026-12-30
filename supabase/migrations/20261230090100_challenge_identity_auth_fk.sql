-- Challenge proof/judging identity contract (PR #488).
-- Live preflight 2026-12-30: 17 profiles, 0 legacy public.users rows,
-- 0 challenge_submissions, 0 submission_votes, 0 challenges.completed_by set.
-- The three FKs below still pointed at legacy public.users, so profile-only
-- (auth.users) accounts could never submit proof, vote, or complete.
-- Repoint only the FK targets to auth.users, preserving constraint names
-- and delete actions. No data rows are touched.
begin;
alter table public.challenge_submissions
  drop constraint challenge_submissions_user_auth_fkey,
  add constraint challenge_submissions_user_auth_fkey foreign key(user_id) references auth.users(id) on delete cascade;
alter table public.submission_votes
  drop constraint submission_votes_user_id_fkey,
  add constraint submission_votes_user_id_fkey foreign key(user_id) references auth.users(id) on delete cascade;
alter table public.challenges
  drop constraint challenges_completed_by_fkey,
  add constraint challenges_completed_by_fkey foreign key(completed_by) references auth.users(id) on delete set null;
commit;
