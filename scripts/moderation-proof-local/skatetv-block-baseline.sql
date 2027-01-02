-- Disposable fixture extension: relevant live schema for persistent blocking.
-- No hosted migration; no production records.
alter table public.profiles add column role text default 'user';
grant select on public.profiles to authenticated;
alter table public.skatetv_clips alter column user_id drop not null;
alter table public.skatetv_clips
 add column likes integer not null default 0,
 add column views integer not null default 0,
 add column review_status text not null default 'unreviewed',
 add column stomped_votes integer not null default 0,
 add column bail_votes integer not null default 0;
create table public.blocked_users(
 id uuid primary key default gen_random_uuid(),
 user_id uuid references public.profiles(id) on delete cascade,
 blocked_user_id uuid references public.profiles(id) on delete cascade,
 blocked_at timestamp default now(),
 unique(user_id,blocked_user_id)
);
alter table public.blocked_users enable row level security;
grant select,insert,update,delete on public.blocked_users to authenticated,service_role;
create policy "Users can view own blocked users" on public.blocked_users for select to authenticated using(user_id=(select auth.uid()));
create policy "Users can block users" on public.blocked_users for insert to authenticated with check(user_id=(select auth.uid()));
create policy "Users can unblock users" on public.blocked_users for delete to authenticated using(user_id=(select auth.uid()));
create policy "Admins can view blocked users" on public.blocked_users for select to authenticated using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role in ('admin','moderator')));
create table public.skatetv_likes(
 id uuid primary key default gen_random_uuid(), user_id uuid references public.profiles(id) on delete cascade,
 clip_id uuid references public.skatetv_clips(id) on delete cascade, created_at timestamptz default now(),
 unique(user_id,clip_id)
);
create table public.skatetv_views(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
 clip_id uuid not null references public.skatetv_clips(id) on delete cascade, viewed_on date not null default current_date, created_at timestamptz not null default now(),
 unique(clip_id,user_id,viewed_on)
);
create table public.spotlight_clip_votes(
 clip_id uuid not null references public.skatetv_clips(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 vote text not null check(vote in ('stomped','bail')), created_at timestamptz not null default now(),
 primary key(clip_id,user_id)
);
alter table public.skatetv_likes enable row level security;
alter table public.skatetv_views enable row level security;
alter table public.spotlight_clip_votes enable row level security;
revoke insert,update,delete on public.skatetv_likes,public.skatetv_views,public.spotlight_clip_votes from public,anon,authenticated;
grant select on public.skatetv_likes,public.skatetv_views,public.spotlight_clip_votes to authenticated,anon,service_role;
create policy users_manage_own_likes on public.skatetv_likes for all to authenticated using(user_id=(select auth.uid()));
create policy skatetv_views_read_own on public.skatetv_views for select to authenticated using(user_id=(select auth.uid()));
create policy spotlight_clip_votes_read_own on public.spotlight_clip_votes for select to authenticated using(user_id=(select auth.uid()));
grant update on public.skatetv_clips to service_role;
-- Exact live RPC definitions retrieved Dec 31, only fixture tables above are reduced.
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
  if not exists (select 1 from public.skatetv_clips where id = p_clip_id) then raise exception 'clip not found'; end if;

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
  if not exists (select 1 from public.skatetv_clips where id = p_clip_id) then raise exception 'clip not found'; end if;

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
 select * into v_clip from public.skatetv_clips where id=p_clip_id for update;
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

revoke execute on function public.record_skatetv_view(uuid),public.toggle_skatetv_like(uuid),public.judge_spotlight_clip(uuid,text) from public,anon;
grant execute on function public.record_skatetv_view(uuid),public.toggle_skatetv_like(uuid),public.judge_spotlight_clip(uuid,text) to authenticated,service_role;
notify pgrst, 'reload schema';

grant select on public.skatetv_clips to anon;

-- Mirror live owner DELETE; moderation must not break owner deletion.
grant delete on public.skatetv_clips to authenticated;
create policy users_delete_own_clips on public.skatetv_clips for delete to authenticated using(user_id=(select auth.uid()));

-- Relevant live review/counter guards, read-only catalog snapshot Jan 1.
-- Milestone is the real pending path tested here; this reduced fixture does
-- not model spotlight scheduling/spot FK validation or playable media.
alter table public.skatetv_clips
 add column milestone text check(milestone is null or milestone='first_land_friday'),
 add column spotlight_id uuid,
 add column featured boolean default false,
 add column video_url text not null;
alter table public.skatetv_clips
 add check(review_status in ('unreviewed','pending','approved','rejected')),
 add check(stomped_votes>=0), add check(bail_votes>=0);
grant insert on public.skatetv_clips to authenticated;
create policy skatetv_clips_insert_own on public.skatetv_clips for insert to authenticated
 with check(user_id=(select auth.uid()) and likes=0 and views=0 and featured=false and video_url is not null and btrim(video_url)<>'');
CREATE OR REPLACE FUNCTION public.protect_clip_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if tg_op='INSERT' then
   new.review_status:=case when new.spotlight_id is not null or new.milestone is not null then 'pending' else 'unreviewed' end;
   new.stomped_votes:=0;new.bail_votes:=0;
 elsif current_user in ('authenticated','anon') and
  (new.review_status is distinct from old.review_status or new.stomped_votes is distinct from old.stomped_votes or new.bail_votes is distinct from old.bail_votes or new.milestone is distinct from old.milestone) then
   raise exception 'Clip review fields are server managed';
 end if;
 return new;
end;$function$;

CREATE OR REPLACE FUNCTION public.protect_skatetv_counters()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if auth.uid() is not null then
    new.user_id:=old.user_id;
    new.featured:=old.featured;
    if coalesce(current_setting('skatequest.trusted_counter_update',true),'')<>'1' then
      new.likes:=old.likes;
      new.views:=old.views;
    end if;
  end if;
  return new;
end; $function$;
create trigger protect_clip_review before insert or update on public.skatetv_clips for each row execute function public.protect_clip_review();
create trigger trg_protect_skatetv_counters before update on public.skatetv_clips for each row execute function public.protect_skatetv_counters();
