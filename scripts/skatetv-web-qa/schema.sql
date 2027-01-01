-- Disposable QA fixture: production catalog read-only Dec 31; only relevant tables/columns, no production rows.
create table public.skate_spots(id uuid primary key,name text);
create table public.spotlight_challenges(id uuid primary key,spot_id uuid references public.skate_spots(id),active boolean,starts_at timestamptz,ends_at timestamptz);
create table public.profiles(
 id uuid not null,
 username text not null,
 display_name text,
 avatar_url text,
 bio text,
 home_park_id uuid,
 city text,
 state text,
 xp integer default 0,
 level integer default 1,
 parks_visited integer default 0,
 challenges_completed integer default 0,
 tricks_landed integer default 0,
 total_sessions integer default 0,
 stance text,
 skill_level text,
 is_public boolean default true,
 created_at timestamp with time zone default now(),
 updated_at timestamp with time zone default now(),
 unlocked_tricks text[] default '{}'::text[],
 completed_challenges text[] default '{}'::text[],
 battle_pass_level integer default 0,
 battle_pass_xp integer default 0,
 charity_points integer default 0,
 total_hours_skated numeric default 0,
 current_streak integer default 0,
 longest_streak integer default 0,
 last_active_date date,
 birthdate date,
 is_minor boolean default false,
 parental_consent_given boolean default false,
 parent_email text,
 account_verified boolean default true,
 daily_streak integer default 0,
 last_daily_challenge date,
 push_token text,
 push_token_updated_at timestamp with time zone,
 role text default 'user'::text not null,
 primary key(id),
 foreign key(id) references auth.users(id) on delete cascade
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon,authenticated;
grant all on public.profiles to service_role;
create table public.skatetv_clips(
 id uuid default gen_random_uuid() not null,
 user_id uuid,
 video_url text not null,
 thumbnail_url text,
 title text,
 trick_name text,
 park_name text,
 latitude double precision,
 longitude double precision,
 likes integer default 0 not null,
 views integer default 0 not null,
 featured boolean default false,
 created_at timestamp with time zone default now(),
 spot_id uuid,
 spotlight_id uuid,
 milestone text,
 review_status text default 'unreviewed'::text not null,
 stomped_votes integer default 0 not null,
 bail_votes integer default 0 not null,
 CHECK ((bail_votes >= 0)),
 CHECK (((milestone IS NULL) OR (milestone = 'first_land_friday'::text))),
 PRIMARY KEY (id),
 CHECK ((review_status = ANY (ARRAY['unreviewed'::text, 'pending'::text, 'approved'::text, 'rejected'::text]))),
 FOREIGN KEY (spot_id) REFERENCES skate_spots(id),
 FOREIGN KEY (spotlight_id) REFERENCES spotlight_challenges(id),
 CHECK ((stomped_votes >= 0)),
 FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
alter table public.skatetv_clips enable row level security;
revoke all on public.skatetv_clips from anon,authenticated;
grant all on public.skatetv_clips to service_role;
create table public.skatetv_likes(
 id uuid default gen_random_uuid() not null,
 user_id uuid,
 clip_id uuid,
 created_at timestamp with time zone default now(),
 FOREIGN KEY (clip_id) REFERENCES skatetv_clips(id) ON DELETE CASCADE,
 PRIMARY KEY (id),
 UNIQUE (user_id, clip_id),
 FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
alter table public.skatetv_likes enable row level security;
revoke all on public.skatetv_likes from anon,authenticated;
grant all on public.skatetv_likes to service_role;
create table public.skatetv_views(
 id uuid default gen_random_uuid() not null,
 clip_id uuid not null,
 user_id uuid not null,
 viewed_on date default CURRENT_DATE not null,
 created_at timestamp with time zone default now() not null,
 FOREIGN KEY (clip_id) REFERENCES skatetv_clips(id) ON DELETE CASCADE,
 UNIQUE (clip_id, user_id, viewed_on),
 PRIMARY KEY (id),
 FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
alter table public.skatetv_views enable row level security;
revoke all on public.skatetv_views from anon,authenticated;
grant all on public.skatetv_views to service_role;
create policy "skatetv_delete_own" on storage.objects for DELETE to authenticated using (((bucket_id = 'skatetv-clips'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "skatetv_upload" on storage.objects for INSERT to authenticated with check (((bucket_id = 'skatetv-clips'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "skatetv_view" on storage.objects for SELECT to public using ((bucket_id = 'skatetv-clips'::text));
create policy "Profiles insert" on public.profiles for INSERT to authenticated with check ((( SELECT auth.uid() AS uid) = id));
create policy "Public profiles are viewable by everyone" on public.profiles for SELECT to public using (((is_public = true) OR (( SELECT auth.uid() AS uid) = id)));
create policy "Users can update own profile" on public.profiles for UPDATE to public using ((( SELECT auth.uid() AS uid) = id));
create policy "anyone_can_view_skatetv" on public.skatetv_clips for SELECT to authenticated using (true);
create policy "skatetv_clips_insert_own" on public.skatetv_clips for INSERT to authenticated with check (((user_id = ( SELECT auth.uid() AS uid)) AND (likes = 0) AND (views = 0) AND (featured = false) AND (video_url IS NOT NULL) AND (btrim(video_url) <> ''::text)));
create policy "users_delete_own_clips" on public.skatetv_clips for DELETE to authenticated using ((user_id = ( SELECT auth.uid() AS uid)));
create policy "users_manage_own_likes" on public.skatetv_likes for ALL to authenticated using ((user_id = ( SELECT auth.uid() AS uid)));
create policy "skatetv_views_read_own" on public.skatetv_views for SELECT to authenticated using ((user_id = ( SELECT auth.uid() AS uid)));
grant INSERT on public.profiles to anon;
grant SELECT on public.profiles to anon;
grant UPDATE on public.profiles to anon;
grant DELETE on public.profiles to anon;
grant INSERT on public.profiles to authenticated;
grant SELECT on public.profiles to authenticated;
grant UPDATE on public.profiles to authenticated;
grant DELETE on public.profiles to authenticated;
grant SELECT on public.skatetv_clips to anon;
grant INSERT on public.skatetv_clips to authenticated;
grant SELECT on public.skatetv_clips to authenticated;
grant UPDATE on public.skatetv_clips to authenticated;
grant DELETE on public.skatetv_clips to authenticated;
grant SELECT on public.skatetv_likes to anon;
grant SELECT on public.skatetv_likes to authenticated;
grant SELECT on public.skatetv_views to anon;
grant SELECT on public.skatetv_views to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('skatetv-clips','skatetv-clips',true,524288000,array['video/mp4','video/quicktime','video/mov','video/webm','image/jpeg','image/jpg','image/png','image/webp','image/heic','image/heif']);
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
CREATE OR REPLACE FUNCTION public.validate_spotlight_clip()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_challenge public.spotlight_challenges%rowtype;
begin
 if new.spotlight_id is not null then
   select * into v_challenge from public.spotlight_challenges where id=new.spotlight_id and active and now()>=starts_at and now()<ends_at;
   if not found or new.spot_id is distinct from v_challenge.spot_id then raise exception 'Spotlight is closed or clip belongs to another spot'; end if;
 end if;
 if new.spot_id is not null then
   select s.name into new.park_name from public.skate_spots s where s.id=new.spot_id;
 end if;
 return new;
end; $function$;
CREATE TRIGGER protect_clip_review BEFORE INSERT OR UPDATE ON public.skatetv_clips FOR EACH ROW EXECUTE FUNCTION protect_clip_review();
CREATE TRIGGER trg_protect_skatetv_counters BEFORE UPDATE ON public.skatetv_clips FOR EACH ROW EXECUTE FUNCTION protect_skatetv_counters();
CREATE TRIGGER validate_spotlight_clip BEFORE INSERT OR UPDATE OF spot_id, spotlight_id ON public.skatetv_clips FOR EACH ROW EXECUTE FUNCTION validate_spotlight_clip();
revoke all on function public.toggle_skatetv_like(uuid),public.record_skatetv_view(uuid) from public,anon;
grant execute on function public.toggle_skatetv_like(uuid),public.record_skatetv_view(uuid) to authenticated;
-- Fault injection only: deterministic actual CHECK rejection after Storage upload for recovery proof.
alter table public.skatetv_clips add constraint qa_forced_rejection check(title <> 'QA deliberate rejected post');
notify pgrst,'reload schema';


-- Add live-relevant report, block and vote-junction contracts for combined-source QA.
create table public.user_reports(
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references public.profiles(id) on delete cascade,
 reported_user_id uuid not null references public.profiles(id) on delete cascade,
 report_type text not null check(report_type in ('abuse','harassment','inappropriate_content','fraud','spam','other')),
 reason text not null, context text, context_id text,
 status text default 'pending' check(status in ('pending','reviewed','resolved','dismissed')),
 moderator_notes text, moderator_id uuid references public.profiles(id) on delete set null,
 reviewed_at timestamptz, created_at timestamptz default now()
);
grant select,insert,update on public.user_reports to anon,authenticated;
alter table public.user_reports enable row level security;
create policy "Users can submit reports" on public.user_reports for insert to authenticated
 with check (reporter_id = (select auth.uid()));
create policy "Users can view their own reports" on public.user_reports for select to authenticated
 using ((reporter_id = (select auth.uid())) or (reported_user_id = (select auth.uid()))
 or coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin');
create policy "Admins can update report status" on public.user_reports for update to authenticated
 using (coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin')
 with check (coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin');
CREATE OR REPLACE FUNCTION public.report_user(p_reporter_id uuid, p_reported_user_id uuid, p_report_type text, p_reason text, p_context text, p_context_id text)
 RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ declare v_id uuid; begin if auth.uid() is null or auth.uid()<>p_reporter_id then raise exception 'not authorized'; end if; if p_reporter_id=p_reported_user_id then raise exception 'cannot report yourself'; end if; select id into v_id from user_reports where reporter_id=p_reporter_id and reported_user_id=p_reported_user_id and created_at>now()-interval '24 hours' and status='pending' limit 1; if v_id is not null then return v_id; end if; insert into user_reports(reporter_id,reported_user_id,report_type,reason,context,context_id) values(p_reporter_id,p_reported_user_id,p_report_type,p_reason,p_context,p_context_id) returning id into v_id; return v_id; end $function$;
revoke execute on function public.report_user(uuid,uuid,text,text,text,text) from public,anon;
grant execute on function public.report_user(uuid,uuid,text,text,text,text) to authenticated;

grant select,insert,update,delete on public.profiles,public.user_reports to service_role;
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
create table public.spotlight_clip_votes(
 clip_id uuid not null references public.skatetv_clips(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 vote text not null check(vote in ('stomped','bail')), created_at timestamptz not null default now(),
 primary key(clip_id,user_id)
);

alter table public.spotlight_clip_votes enable row level security;
revoke insert,update,delete on public.spotlight_clip_votes from public,anon,authenticated;
grant select on public.spotlight_clip_votes to authenticated,anon,service_role;
create policy spotlight_clip_votes_read_own on public.spotlight_clip_votes for select to authenticated using(user_id=(select auth.uid()));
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

