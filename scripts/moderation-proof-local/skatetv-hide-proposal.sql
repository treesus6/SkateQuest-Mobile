-- REVIEW ONLY: apply after skatetv-block-proposal.sql to isolated fixture.
-- Hide/reinstate reported content without conflating peer judging and safety
-- moderation. Keep the clip owner able to view/delete their original, but
-- deny new engagement by everyone while hidden. Public object URLs are not revoked.
create table skatetv_private.clip_moderation (
 clip_id uuid primary key references public.skatetv_clips(id) on delete cascade,
 hidden boolean not null,
 report_id uuid not null,
 actor_id uuid not null,
 changed_at timestamptz not null default now()
);
alter table skatetv_private.clip_moderation enable row level security;
revoke all on skatetv_private.clip_moderation from public,anon,authenticated;
-- No policies for app roles; only trusted definer reads/writes. The state
-- survives report deletion, but is removed if its clip is deleted.
create function skatetv_private.can_engage_clip(p_clip uuid,p_owner uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select skatetv_private.can_view_owner(p_owner)
  and not exists(select 1 from skatetv_private.clip_moderation m where m.clip_id=p_clip and m.hidden)
$$;
revoke all on function skatetv_private.can_engage_clip(uuid,uuid) from public,anon,authenticated;
create function skatetv_private.can_read_clip(p_clip uuid,p_owner uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select auth.uid() is not null and ((p_owner=auth.uid()) is true or skatetv_private.can_engage_clip(p_clip,p_owner))
$$;
revoke all on function skatetv_private.can_read_clip(uuid,uuid) from public,anon,authenticated;
grant execute on function skatetv_private.can_read_clip(uuid,uuid) to authenticated;
alter policy anyone_can_view_skatetv on public.skatetv_clips
 using (skatetv_private.can_read_clip(id,user_id));

-- Called only by the two authorized definer RPCs below. Match the existing
-- trusted app_metadata admin rule, not user_metadata or client profile fields.
create function skatetv_private.reported_clip(p_report_id uuid)
returns uuid language plpgsql security invoker set search_path=''
as $$
declare v_clip uuid;
begin
 if auth.uid() is null or coalesce(auth.jwt()->'app_metadata'->>'role','') <> 'admin' then
  raise exception 'not authorized' using errcode='42501';
 end if;
 select c.id into v_clip
 from public.user_reports r join public.skatetv_clips c on c.id::text=r.context_id and c.user_id=r.reported_user_id
 where r.id=p_report_id and r.context='skatetv_clip';
 if not found then raise exception 'reported clip not found'; end if;
 return v_clip;
end;
$$;
revoke all on function skatetv_private.reported_clip(uuid) from public,anon,authenticated;

create function public.get_skatetv_clip_moderation(p_report_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_clip uuid; v_hidden boolean;
begin
 v_clip:=skatetv_private.reported_clip(p_report_id);
 select m.hidden into v_hidden from skatetv_private.clip_moderation m where m.clip_id=v_clip;
 return jsonb_build_object('clip_id',v_clip,'hidden',coalesce(v_hidden,false));
end;
$$;
revoke all on function public.get_skatetv_clip_moderation(uuid) from public,anon,authenticated;
grant execute on function public.get_skatetv_clip_moderation(uuid) to authenticated;

create function public.set_skatetv_clip_hidden(p_report_id uuid,p_hidden boolean)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_clip uuid;
begin
 v_clip:=skatetv_private.reported_clip(p_report_id);
 if p_hidden is null then raise exception 'hidden state required'; end if;
 -- Serialize changes for this clip and avoid dangling state on owner deletion.
 perform 1 from public.skatetv_clips c where c.id=v_clip for update;
 if not found then raise exception 'reported clip not found'; end if;
 insert into skatetv_private.clip_moderation(clip_id,hidden,report_id,actor_id)
 values(v_clip,p_hidden,p_report_id,auth.uid())
 on conflict(clip_id) do update
 set hidden=excluded.hidden,report_id=excluded.report_id,actor_id=excluded.actor_id,changed_at=now()
 where clip_moderation.hidden is distinct from excluded.hidden;
 return jsonb_build_object('clip_id',v_clip,'hidden',p_hidden);
end;
$$;
revoke all on function public.set_skatetv_clip_hidden(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_skatetv_clip_hidden(uuid,boolean) to authenticated;

-- Retain the independent peer-review status and all existing counter logic.
CREATE OR REPLACE FUNCTION public.record_skatetv_view(p_clip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_views integer;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if not exists (select 1 from public.skatetv_clips where id = p_clip_id and skatetv_private.can_engage_clip(id,user_id)) then raise exception 'clip not found'; end if;

  insert into public.skatetv_views(clip_id, user_id, viewed_on)
  values(p_clip_id, v_user_id, current_date)
  on conflict(clip_id, user_id, viewed_on) do nothing;

  select count(*)::integer into v_views from public.skatetv_views where clip_id = p_clip_id;
  perform set_config('skatequest.trusted_counter_update', '1', true);
  update public.skatetv_clips set views = v_views where id = p_clip_id;
  perform set_config('skatequest.trusted_counter_update', '0', true);
  return jsonb_build_object('views', v_views);
end;
$function$;

CREATE OR REPLACE FUNCTION public.toggle_skatetv_like(p_clip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_liked boolean;
  v_likes integer;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if not exists (select 1 from public.skatetv_clips where id = p_clip_id and skatetv_private.can_engage_clip(id,user_id)) then raise exception 'clip not found'; end if;

  if exists (select 1 from public.skatetv_likes where user_id = v_user_id and clip_id = p_clip_id) then
    delete from public.skatetv_likes where user_id = v_user_id and clip_id = p_clip_id;
    v_liked := false;
  else
    insert into public.skatetv_likes(user_id, clip_id)
    values(v_user_id, p_clip_id)
    on conflict(user_id, clip_id) do nothing;
    v_liked := true;
  end if;

  select count(*)::integer into v_likes from public.skatetv_likes where clip_id = p_clip_id;
  perform set_config('skatequest.trusted_counter_update', '1', true);
  update public.skatetv_clips set likes = v_likes where id = p_clip_id;
  perform set_config('skatequest.trusted_counter_update', '0', true);
  return jsonb_build_object('liked', v_liked, 'likes', v_likes);
end;
$function$;

CREATE OR REPLACE FUNCTION public.judge_spotlight_clip(p_clip_id uuid, p_vote text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid:=auth.uid();v_clip public.skatetv_clips%rowtype;v_up integer;v_down integer;v_status text;
begin
 if v_user is null then raise exception 'authentication required';end if;
 if p_vote is null or p_vote not in ('stomped','bail') then raise exception 'invalid vote';end if;
 select * into v_clip from public.skatetv_clips where id=p_clip_id and skatetv_private.can_engage_clip(id,user_id) for update;
 if not found then raise exception 'clip not found';end if;
 if v_clip.user_id=v_user then raise exception 'cannot judge own submission';end if;
 if v_clip.review_status<>'pending' then raise exception 'clip no longer pending';end if;
 if exists(select 1 from public.spotlight_clip_votes where clip_id=p_clip_id and user_id=v_user) then raise exception 'already voted';end if;
 insert into public.spotlight_clip_votes(clip_id,user_id,vote) values(p_clip_id,v_user,p_vote);
 select count(*) filter(where vote='stomped'),count(*) filter(where vote='bail') into v_up,v_down from public.spotlight_clip_votes where clip_id=p_clip_id;
 v_status:=case when v_up+v_down<3 then 'pending' when v_up>v_down then 'approved' else 'rejected' end;
 update public.skatetv_clips set stomped_votes=v_up,bail_votes=v_down,review_status=v_status where id=p_clip_id;
 return jsonb_build_object('success',true,'status',upper(v_status),'judge_xp',0,'xp_earned',0,'bonus_xp',0);
end;$function$;

notify pgrst, 'reload schema';
