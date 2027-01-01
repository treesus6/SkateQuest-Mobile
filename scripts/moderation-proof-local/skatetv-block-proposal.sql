-- REVIEW ONLY. Reciprocal SkateTV visibility for persisted blocks, not
-- a global community block or private media URL revocation. Never auto-apply.
-- Private helper needs definer only because a user cannot read incoming
-- blocked_users rows. It returns only visibility relative to auth.uid().
create schema skatetv_private;
revoke all on schema skatetv_private from public,anon,authenticated;
grant usage on schema skatetv_private to authenticated;
create function skatetv_private.can_view_owner(p_owner uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select auth.uid() is not null and (
  p_owner is null or p_owner=auth.uid() or not exists (
   select 1 from public.blocked_users b
   where (b.user_id=auth.uid() and b.blocked_user_id=p_owner)
      or (b.user_id=p_owner and b.blocked_user_id=auth.uid())
  )
 );
$$;
revoke all on function skatetv_private.can_view_owner(uuid) from public,anon,authenticated;
grant execute on function skatetv_private.can_view_owner(uuid) to authenticated;
alter policy anyone_can_view_skatetv on public.skatetv_clips
 using (skatetv_private.can_view_owner(user_id));
-- The existing SECURITY DEFINER RPCs bypass row policies, so explicitly
-- enforce the same visibility predicate; preserve signatures/ACL/counters.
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
  if not exists (select 1 from public.skatetv_clips where id = p_clip_id and skatetv_private.can_view_owner(user_id)) then raise exception 'clip not found'; end if;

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
  if not exists (select 1 from public.skatetv_clips where id = p_clip_id and skatetv_private.can_view_owner(user_id)) then raise exception 'clip not found'; end if;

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
 select * into v_clip from public.skatetv_clips where id=p_clip_id and skatetv_private.can_view_owner(user_id) for update;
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
