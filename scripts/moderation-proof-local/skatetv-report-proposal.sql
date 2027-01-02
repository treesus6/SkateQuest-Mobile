-- REVIEW ONLY. Apply after existing insert and subject-privacy proposals
-- in the disposable fixture; never auto-apply against a hosted project.
-- Existing six-argument API, privileges, and legacy non-clip behavior retained.
-- Explicit clip context binds the report to the actual visible clip owner.
alter policy "Users can submit reports" on public.user_reports
  with check (
    reporter_id = (select auth.uid())
    and reporter_id <> reported_user_id
    and status = 'pending'
    and moderator_id is null
    and moderator_notes is null
    and reviewed_at is null
    and (
      context is distinct from 'skatetv_clip'
      or exists (
        select 1 from public.skatetv_clips c
        where c.id::text = user_reports.context_id
          and c.user_id = user_reports.reported_user_id
      )
    )
  );

create or replace function public.report_user(
  p_reporter_id uuid, p_reported_user_id uuid, p_report_type text,
  p_reason text, p_context text, p_context_id text
) returns uuid language plpgsql security invoker set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  if auth.uid() is null or auth.uid() is distinct from p_reporter_id then
    raise exception 'not authorized';
  end if;
  if p_reporter_id = p_reported_user_id then
    raise exception 'cannot report yourself';
  end if;
  if p_context = 'skatetv_clip' and not exists (
    select 1 from public.skatetv_clips c
    where c.id::text = p_context_id and c.user_id = p_reported_user_id
  ) then
    raise exception 'clip not found for reported user';
  end if;

  -- Serialize retries from this actor/subject so two RPCs cannot both
  -- observe no pending report. Clip reports dedupe by clip, not just owner.
  perform pg_advisory_xact_lock(hashtextextended(
    'report_user:' || p_reporter_id::text || ':' || p_reported_user_id::text, 0
  ));
  select id into v_id from public.user_reports
    where reporter_id = p_reporter_id
      and reported_user_id = p_reported_user_id
      and created_at > now() - interval '24 hours'
      and status = 'pending'
      and (
        (p_context = 'skatetv_clip' and context = 'skatetv_clip' and context_id = p_context_id)
        or (p_context is distinct from 'skatetv_clip' and context is distinct from 'skatetv_clip')
      )
    order by created_at, id limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.user_reports(reporter_id,reported_user_id,report_type,reason,context,context_id)
    values(p_reporter_id,p_reported_user_id,p_report_type,p_reason,p_context,p_context_id)
    returning id into v_id;
  return v_id;
end;
$function$;
