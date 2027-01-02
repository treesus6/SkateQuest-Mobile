-- Local-only reduced fixture of live catalog: no live rows.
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

create policy "skatetv_delete_own" on storage.objects for DELETE to authenticated using (((bucket_id = 'skatetv-clips'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "skatetv_upload" on storage.objects for INSERT to authenticated with check (((bucket_id = 'skatetv-clips'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "skatetv_view" on storage.objects for SELECT to public using ((bucket_id = 'skatetv-clips'::text));
create policy "Profiles insert" on public.profiles for INSERT to authenticated with check ((( SELECT auth.uid() AS uid) = id));
create policy "Public profiles are viewable by everyone" on public.profiles for SELECT to public using (((is_public = true) OR (( SELECT auth.uid() AS uid) = id)));
create policy "Users can update own profile" on public.profiles for UPDATE to public using ((( SELECT auth.uid() AS uid) = id));
grant INSERT on public.profiles to anon;
grant SELECT on public.profiles to anon;
grant UPDATE on public.profiles to anon;
grant DELETE on public.profiles to anon;
grant INSERT on public.profiles to authenticated;
grant SELECT on public.profiles to authenticated;
grant UPDATE on public.profiles to authenticated;
grant DELETE on public.profiles to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('skatetv-clips','skatetv-clips',true,524288000,array['video/mp4','video/quicktime','video/mov','video/webm','image/jpeg','image/jpg','image/png','image/webp','image/heic','image/heif']);

create table public.media(
 id uuid primary key default gen_random_uuid(), user_id uuid references public.profiles(id) on delete cascade,
 type text check(type in ('photo','video')), url text not null, thumbnail_url text, file_size integer,
 duration integer, caption text, trick_name text, spot_id uuid references public.skate_spots(id) on delete set null,
 likes_count integer default 0, created_at timestamptz default now()
);
create table public.activity_feed(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
 activity_type text not null, title text not null, description text, xp_earned integer not null default 0,
 media_id uuid references public.media(id) on delete set null, created_at timestamptz not null default now()
);
alter table public.media enable row level security;
alter table public.activity_feed enable row level security;
revoke all on public.media,public.activity_feed from anon,authenticated;
grant select on public.media to anon,authenticated;
grant insert,delete on public.media to authenticated;
grant select,insert,delete on public.activity_feed to authenticated;
grant all on public.media,public.activity_feed to service_role;
create policy "Anyone can view media" on public.media for select to public using (true);
create policy "Users can delete own media" on public.media for delete to public using ((select auth.uid())=user_id);
create policy "Users can upload own media with zero engagement" on public.media for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(likes_count,0)=0 and url is not null and btrim(url)<>'');
create policy "Users can post own nonreward activity" on public.activity_feed for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(xp_earned,0)=0);
create policy activity_feed_delete_own on public.activity_feed for delete to authenticated using(user_id=(select auth.uid()));
create policy activity_feed_view on public.activity_feed for select to authenticated using(true);
