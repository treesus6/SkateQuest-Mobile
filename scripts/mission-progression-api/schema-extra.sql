-- Extend only disposable prior challenge QA schema for progression activity.
-- No production rows or keys. All activity rows are synthetic server fixtures.
alter table public.profiles add column skill_level text;
alter table public.skate_spots add column name text,add column latitude double precision,add column longitude double precision,add column spot_type text,add column status text,add column bust_risk text;
create table public.skate_activity_sessions(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),spot_id uuid references skate_spots(id),started_at timestamptz,ended_at timestamptz,active_seconds integer,status text,trick_count integer not null default 0);
create table public.bingo_cell_submissions(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),trick_name text,video_url text,status text,submitted_at timestamptz,reviewed_at timestamptz);
create table public.spot_mission_routes(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),status text,started_at timestamptz,completed_at timestamptz);
create table public.crew_battles(id uuid primary key default gen_random_uuid(),status text,ends_at timestamptz);
create table public.crew_battle_votes(id uuid primary key default gen_random_uuid(),battle_id uuid references crew_battles(id),user_id uuid references profiles(id),created_at timestamptz);
create table public.crew_territory_claims(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),spot_id uuid references skate_spots(id),created_at timestamptz);
alter table public.skate_activity_sessions enable row level security;
alter table public.bingo_cell_submissions enable row level security;
alter table public.spot_mission_routes enable row level security;
alter table public.crew_battles enable row level security;
alter table public.crew_battle_votes enable row level security;
alter table public.crew_territory_claims enable row level security;
revoke all on public.skate_activity_sessions,public.bingo_cell_submissions,public.spot_mission_routes,public.crew_battles,public.crew_battle_votes,public.crew_territory_claims from anon,authenticated;
grant all on public.skate_activity_sessions,public.bingo_cell_submissions,public.spot_mission_routes,public.crew_battles,public.crew_battle_votes,public.crew_territory_claims to service_role;
insert into public.skate_spots(id,name,latitude,longitude,spot_type,status,bust_risk) values ('07872426-2599-4d26-8f54-9ef77d68f541','Pier Park Skate Park',45.6031142,-122.7604865,'PARK','active','LOW');

create table public.trick_dictionary(id uuid primary key default gen_random_uuid(),name text not null);
insert into public.trick_dictionary(name) values('Ollie'),('Manual'),('Kickflip'),('Shove-it'),('Tre Flip'),('Tre Flip (360 Flip)');
