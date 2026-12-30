CREATE OR REPLACE FUNCTION public.submit_challenge_proof(p_challenge_id uuid, p_media_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_video_url text;
  v_media_type text;
  v_active boolean;
  v_status text;
  v_challenger_id uuid;
  v_starts_at timestamptz;
  v_expires_at timestamptz;
  v_submission_id uuid;
  v_existing_status text;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;

  select m.url, m.type into v_video_url, v_media_type
  from public.media m
  where m.id = p_media_id and m.user_id = v_user_id;
  if not found or v_video_url is null then raise exception 'owned media proof not found'; end if;
  if v_media_type is distinct from 'video' then raise exception 'challenge proof must be a video'; end if;

  select active,status,challenger_id,starts_at,expires_at
    into v_active,v_status,v_challenger_id,v_starts_at,v_expires_at
  from public.challenges
  where id=p_challenge_id;
  if not found then raise exception 'challenge not found'; end if;
  if coalesce(v_active,false) is not true or v_status <> 'pending' then
    raise exception 'challenge is not active';
  end if;
  if v_challenger_id is not null and v_challenger_id <> v_user_id then
    raise exception 'this challenge belongs to another skater';
  end if;
  if v_starts_at is not null and v_starts_at > now() then raise exception 'challenge has not started'; end if;
  if v_expires_at is not null and v_expires_at <= now() then raise exception 'challenge has expired'; end if;

  select id,status into v_submission_id,v_existing_status
  from public.challenge_submissions
  where challenge_id=p_challenge_id and user_id=v_user_id
  for update;

  if found then
    if v_existing_status='PENDING' then raise exception 'you already have a pending submission'; end if;
    if v_existing_status='APPROVED' then raise exception 'challenge already approved for this account'; end if;

    delete from public.submission_votes where submission_id=v_submission_id;
    update public.challenge_submissions
    set video_url=v_video_url,
        status='PENDING',
        stomped_votes=0,
        bail_votes=0,
        submitted_at=now(),
        approved_at=null
    where id=v_submission_id;
  else
    insert into public.challenge_submissions(challenge_id,user_id,video_url,status)
    values(p_challenge_id,v_user_id,v_video_url,'PENDING')
    returning id into v_submission_id;
  end if;

  insert into public.challenge_completions(user_id,challenge_id,video_url,completed,verified,updated_at)
  values(v_user_id,p_challenge_id,v_video_url,false,false,now())
  on conflict(user_id,challenge_id) do update
  set video_url=excluded.video_url,
      completed=false,
      completed_at=null,
      verified=false,
      verified_by=null,
      updated_at=now();

  return jsonb_build_object('success',true,'submission_id',v_submission_id,'status','PENDING');
end;
$function$;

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

CREATE OR REPLACE FUNCTION private.award_judge_participation(p_user_id uuid, p_vote_reward_key text, p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_total integer:=0;
  v_judge_xp integer:=0;
  v_bonus integer:=0;
begin
  if p_user_id is null then return jsonb_build_object('judge_xp',0,'bonus_xp',0,'total_votes',0); end if;

  v_judge_xp:=private.award_ledgered_xp(p_user_id,p_vote_reward_key,p_source,10);

  select
    coalesce((select count(*) from public.submission_votes where user_id=p_user_id),0)+
    coalesce((select count(*) from public.bounty_submission_votes where user_id=p_user_id),0)+
    coalesce((select count(*) from public.spot_claim_submission_votes where user_id=p_user_id),0)+
    coalesce((select count(*) from public.bingo_cell_submission_votes where user_id=p_user_id),0)
  into v_total;

  if v_total>0 and v_total%5=0 then
    v_bonus:=private.award_ledgered_xp(
      p_user_id,
      'judge_milestone:'||v_total::text,
      'judge_milestone',
      50
    );
  end if;

  return jsonb_build_object('judge_xp',v_judge_xp,'bonus_xp',v_bonus,'total_votes',v_total);
end;
$function$;

CREATE OR REPLACE FUNCTION private.award_ledgered_xp(p_user_id uuid, p_reward_key text, p_source text, p_amount integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_remaining integer := greatest(coalesce(p_amount,0),0);
  v_chunk integer;
  v_index integer := 1;
  v_inserted boolean;
  v_awarded integer := 0;
begin
  if p_user_id is null or p_reward_key is null or btrim(p_reward_key)='' or v_remaining<=0 then
    return 0;
  end if;

  while v_remaining>0 loop
    v_chunk:=least(500,v_remaining);
    insert into public.xp_reward_ledger(user_id,reward_key,source,xp_amount)
    values(
      p_user_id,
      case when p_amount>500 then p_reward_key||':'||v_index::text else p_reward_key end,
      p_source,
      v_chunk
    )
    on conflict(user_id,reward_key) do nothing;
    get diagnostics v_inserted=row_count;
    if v_inserted then
      perform public.increment_user_xp(p_user_id,v_chunk);
      v_awarded:=v_awarded+v_chunk;
    end if;
    v_remaining:=v_remaining-v_chunk;
    v_index:=v_index+1;
  end loop;

  return v_awarded;
end;
$function$;
