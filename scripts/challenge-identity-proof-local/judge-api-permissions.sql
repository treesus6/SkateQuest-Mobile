-- Match observed production RPC privileges inside disposable fixture only.
revoke execute on function public.judge_challenge_submission(uuid,text) from public,anon;
grant execute on function public.judge_challenge_submission(uuid,text) to authenticated;
revoke execute on function private.award_judge_participation(uuid,text,text),private.award_ledgered_xp(uuid,text,text,integer) from public,anon,authenticated;
notify pgrst,'reload schema';
