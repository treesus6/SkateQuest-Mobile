-- Additional read-only synthetic UI context; not production migration.
create table public.skate_spots(id uuid primary key,name text not null,latitude double precision,longitude double precision,difficulty text,spot_type text,tricks text[] default '{}',obstacles text[] default '{}',rating numeric,rating_count integer,potential_rating numeric,difficulty_rating numeric);
create table public.spot_photos(id uuid primary key default gen_random_uuid(),spot_id uuid references skate_spots(id),media_id uuid references media(id));
create table public.challenges(id uuid primary key default gen_random_uuid(),spot_id uuid references skate_spots(id),created_at timestamptz default now());
create table public.spot_conditions(id uuid primary key default gen_random_uuid(),spot_id uuid references skate_spots(id),reported_by uuid constraint spot_conditions_reported_by_profiles_fkey references profiles(id),created_at timestamptz default now(),expires_at timestamptz);
create table public.spot_comments(id uuid primary key default gen_random_uuid(),spot_id uuid references skate_spots(id),user_id uuid references profiles(id),content text,created_at timestamptz default now());
create table public.skate_sessions(id uuid primary key default gen_random_uuid(),title text,spot_id uuid references skate_spots(id),scheduled_time timestamptz,creator_id uuid references profiles(id),max_participants int,participants uuid[]);
alter table spot_claims add column status text,add column video_url text,add column trick_description text,add column claimed_at timestamptz,add constraint spot_claims_user_id_fkey foreign key(user_id) references profiles(id);
alter table crews add column name text,add column color_hex text;
alter table crew_members add constraint crew_members_crew_id_fkey foreign key(crew_id) references crews(id);
create table public.crew_territories(spot_id uuid references skate_spots(id),crew_id uuid constraint crew_territories_crew_id_fkey references crews(id),total_points int);
create table public.ghost_clips(id uuid primary key default gen_random_uuid(),spot_id uuid references skate_spots(id));
create table public.live_checkins(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),expires_at timestamptz,created_at timestamptz);
create table public.daily_quests(id uuid primary key default gen_random_uuid(),title text,description text,xp_reward int,quest_type text,active bool,frozen bool);
create table public.skatetv_clips(id uuid primary key default gen_random_uuid(),title text,thumbnail_url text,likes int,views int,trick_name text,park_name text,created_at timestamptz,user_id uuid references profiles(id));
create table public.bounties(id uuid primary key default gen_random_uuid(),trick_name text,park_name text,xp_reward int,status text);
alter table profiles add column avatar_url text,add column streak_days integer;
alter table media add column thumbnail_url text,add column url text,add column created_at timestamptz default now();
-- Data here is synthetic and read-only for the signed-in test account.
do $$
declare n text;
begin
 foreach n in array array['skate_spots','spot_photos','challenges','spot_conditions','spot_comments','skate_sessions','spot_claims','crews','crew_members','crew_territories','ghost_clips','live_checkins','daily_quests','skatetv_clips','bounties'] loop
  execute format('alter table public.%I enable row level security',n);
  execute format('revoke all on public.%I from anon,authenticated',n);
  execute format('grant select on public.%I to authenticated',n);
  execute format('create policy "Fixture read only" on public.%I for select to authenticated using(true)',n);
 end loop;
end $$;
grant select on media to authenticated;
create policy "Read synthetic media" on media for select to authenticated using(true);
insert into skate_spots(id,name,latitude,longitude,difficulty,spot_type)
values ('11111111-1111-4111-8111-111111111111','Synthetic QA Skate Spot',45.6387,-122.6716,'Beginner','park');
