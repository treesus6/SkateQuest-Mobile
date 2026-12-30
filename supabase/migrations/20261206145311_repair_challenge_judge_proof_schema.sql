-- Reconstructed from the live Supabase migration history.
-- Remote version 20261206145311 (name: repair_challenge_judge_proof_schema) was applied to production via the
-- Management API, so no local file existed for it and the Supabase
-- branching check failed ('Remote migration versions not found in
-- local migrations directory'). The SQL below is the exact recorded
-- statement from supabase_migrations.schema_migrations. Do not edit
-- the body: it must stay identical to what is live.

-- Repair the deployed challenge vote RPC against the actual proof columns.
begin;

CREATE OR REPLACE FUNCTION public.judge_challenge_submission(p_submission_id uuid, p_vote text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_judge_id uuid:=auth.uid();
  v_submitter_id uuid;
  v_challenge_id uuid;
  v_media_id uuid;
  v_video_url text;
  v_status text;
  v_vote text:=upper(btrim(coalesce(p_vote,'')));
  v_stomped integer;
  v_bail integer;
  v_reward integer:=0;
  v_title text;
  v_vote_id uuid;
  v_judge jsonb;
  v_submitter_xp integer:=0;
begin
  if v_judge_id is null then raise exception 'authentication required'; end if;
  if v_vote not in ('STOMPED','BAIL') then raise exception 'invalid vote'; end if;

  select user_id,challenge_id,video_url,status
  into v_submitter_id,v_challenge_id,v_video_url,v_status
  from public.challenge_submissions where id=p_submission_id for update;
  if not found then raise exception 'submission not found'; end if;
  if v_submitter_id=v_judge_id then raise exception 'cannot vote on your own submission'; end if;
  if v_status<>'PENDING' then raise exception 'submission is no longer pending'; end if;

  select coalesce(xp_reward,0),title into v_reward,v_title
  from public.challenges
  where id=v_challenge_id and active=true and status='pending' and (expires_at is null or expires_at>now());
  if not found then
    raise exception 'challenge is no longer active';
  end if;

  begin
    insert into public.submission_votes(submission_id,user_id,vote)
    values(p_submission_id,v_judge_id,v_vote)
    returning id into v_vote_id;
  exception when unique_violation then
    raise exception 'already voted';
  end;

  select count(*) filter(where vote='STOMPED')::integer,
         count(*) filter(where vote='BAIL')::integer
  into v_stomped,v_bail
  from public.submission_votes where submission_id=p_submission_id;

  update public.challenge_submissions
  set stomped_votes=v_stomped,bail_votes=v_bail
  where id=p_submission_id;

  v_judge:=private.award_judge_participation(
    v_judge_id,
    'challenge_judge_vote:'||v_vote_id::text,
    'challenge_judge_vote'
  );

  if v_bail>=3 then
    update public.challenge_submissions
    set status='REJECTED',approved_at=null
    where id=p_submission_id and status='PENDING';
  elsif v_stomped>=10 then
    update public.challenge_submissions
    set status='APPROVED',approved_at=now()
    where id=p_submission_id and status='PENDING';

    if found then
      insert into public.challenge_completions(user_id,challenge_id,completed,verified,completed_at)
      values(v_submitter_id,v_challenge_id,true,true,now())
      on conflict(user_id,challenge_id) do update
      set completed=true,verified=true,completed_at=coalesce(public.challenge_completions.completed_at,now());

      update public.challenges
      set completed_by=v_submitter_id,completed_at=now(),status='completed'
      where id=v_challenge_id and status='pending';

      v_submitter_xp:=private.award_ledgered_xp(
        v_submitter_id,
        'challenge_submission:'||p_submission_id::text,
        'challenge_completion',
        v_reward
      );

      -- Proof submission stores the URL, not a media FK. Link only an
      -- unambiguous, same-owner video; the feed's media_id is optional.
      select case when count(*)=1 then (array_agg(candidate.id))[1] else null end
      into v_media_id
      from (
        select m.id from public.media m
        where m.user_id=v_submitter_id and m.type='video' and m.url=v_video_url
        order by m.id
        limit 2
        for key share
      ) candidate;

      insert into public.activity_feed(user_id,activity_type,title,description,xp_earned,media_id)
      values(
        v_submitter_id,
        'challenge_completed',
        'Challenge approved: '||coalesce(v_title,'SkateQuest challenge'),
        'Community judges approved the video proof.',
        v_submitter_xp,
        v_media_id
      );
    end if;
  end if;

  return jsonb_build_object(
    'success',true,
    'status',(select status from public.challenge_submissions where id=p_submission_id),
    'judge_xp',coalesce((v_judge->>'judge_xp')::integer,0),
    'bonus_xp',coalesce((v_judge->>'bonus_xp')::integer,0),
    'stomped_votes',v_stomped,
    'bail_votes',v_bail,
    'challenge_reward',v_submitter_xp
  );
end;
$function$;
revoke all on function public.judge_challenge_submission(uuid,text) from public, anon;
grant execute on function public.judge_challenge_submission(uuid,text) to authenticated;

commit;
