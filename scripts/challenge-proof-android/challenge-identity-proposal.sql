-- REVIEW ONLY. Do not run until explicitly approved and validated against live data.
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
