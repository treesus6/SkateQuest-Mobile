-- Synthetic minimal, disposable schema only. Never apply to a connected project.
create role anon; create role authenticated; create role service_role;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated,anon;
create table public.profiles(id uuid primary key, skill_level text, xp int default 0, level int default 1,updated_at timestamptz default now());
create function public.calculate_level(int) returns int language sql immutable as $$ select 1 $$;
create table public.xp_reward_ledger(id uuid primary key default gen_random_uuid(), user_id uuid not null, reward_key text not null, source text not null, xp_amount int not null, created_at timestamptz default now(), applied_at timestamptz, unique(user_id,reward_key));
create table public.skate_activity_sessions(id uuid primary key default gen_random_uuid(),user_id uuid not null,spot_id uuid,started_at timestamptz not null,ended_at timestamptz,active_seconds int,status text not null,trick_count int default 0);
create table public.challenges(id uuid primary key default gen_random_uuid(), trick text);
create table public.challenge_completions(id uuid primary key default gen_random_uuid(),user_id uuid not null,challenge_id uuid not null,completed boolean,verified boolean,completed_at timestamptz);
create table public.challenge_submissions(id uuid primary key default gen_random_uuid(),user_id uuid not null,challenge_id uuid not null,video_url text not null,status text,submitted_at timestamptz);
create table public.bingo_cell_submissions(id uuid primary key default gen_random_uuid(),user_id uuid not null,trick_name text not null,video_url text not null,status text,reviewed_at timestamptz,submitted_at timestamptz);
create table public.crew_members(crew_id uuid not null,user_id uuid not null,joined_at timestamptz not null);
create table public.spot_mission_routes(id uuid primary key default gen_random_uuid(),user_id uuid not null,status text,completed_at timestamptz,started_at timestamptz);
insert into profiles(id,skill_level) values ('00000000-0000-0000-0000-000000000001','beginner'),('00000000-0000-0000-0000-000000000002','advanced');

create table public.crew_battles(id uuid default gen_random_uuid(),status text,ends_at timestamptz);
create table public.crew_battle_votes(battle_id uuid,user_id uuid,created_at timestamptz);
alter table public.challenges add column spot_id uuid,add column challenger_id uuid,add column status text,add column title text, add column description text,add column xp_reward int,add column challenge_type text,add column difficulty int,add column active bool,add column starts_at timestamptz,add column mission_category text,add column template_key text,add column expires_at timestamptz;
create table public.skate_spots(id uuid primary key,name text,latitude float8,longitude float8,spot_type text,status text,bust_risk text);
insert into public.skate_spots values ('07872426-2599-4d26-8f54-9ef77d68f541','Pier Park Skate Park',45.6031142,-122.7604865,'PARK','active','LOW');
create table public.crew_territory_claims(id uuid default gen_random_uuid(),user_id uuid,spot_id uuid,created_at timestamptz);
insert into public.skate_spots(id,name,latitude,longitude,spot_type,status,bust_risk)
select ('00000000-0000-0000-0000-00000000000'||i)::uuid,'Synthetic park '||i,1,1,'PARK','active','LOW' from generate_series(3,5) i;
-- Exercise the existing production-source proof RPCs against synthetic records.
alter table public.challenges add column completed_by uuid, add column completed_at timestamptz;
alter table public.challenge_completions add column video_url text,add column updated_at timestamptz,add column verified_by uuid,add unique(user_id,challenge_id);
alter table public.challenge_submissions add column stomped_votes int default 0,add column bail_votes int default 0,add column approved_at timestamptz,add unique(user_id,challenge_id);
create table public.media(id uuid primary key,user_id uuid,type text,url text);
create table public.submission_votes(id uuid primary key default gen_random_uuid(),submission_id uuid,user_id uuid,vote text,unique(submission_id,user_id));
create table public.bounty_submission_votes(user_id uuid);
create table public.spot_claim_submission_votes(user_id uuid);
create table public.bingo_cell_submission_votes(user_id uuid);
create table public.activity_feed(user_id uuid,activity_type text,title text,description text,xp_earned int,media_id uuid);
insert into profiles(id,skill_level) select ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,'beginner' from generate_series(1,10) i;
insert into public.media values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','video','https://example.invalid/synthetic-park-proof.mp4'),('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','video','https://example.invalid/synthetic-other.mp4');
-- Mirror the live legacy targeting identity mismatch (no public.users rows).
create table auth.users(id uuid primary key);
create table public.users(id uuid primary key);
insert into auth.users select id from profiles;
alter table profiles add foreign key(id) references auth.users(id) on delete cascade;
alter table public.challenges add column issued_by_user_id uuid;
alter table public.challenges add constraint challenges_challenger_id_fkey foreign key(challenger_id) references public.users(id) on delete cascade;
alter table public.challenges add constraint challenges_issued_by_user_id_fkey foreign key(issued_by_user_id) references public.users(id) on delete set null;
alter table public.challenges enable row level security;
create policy fixture_active_challenge_read on public.challenges for select to authenticated using(active or challenger_id=auth.uid());
alter table public.challenge_submissions enable row level security;
create policy fixture_proof_read on public.challenge_submissions for select to authenticated using(true);
grant select on public.challenges,public.challenge_submissions to authenticated;

create table public.trick_dictionary(id uuid primary key default gen_random_uuid(),name text not null);
insert into public.trick_dictionary(name) values('Ollie'),('Manual'),('Kickflip'),('Shove-it'),('Tre Flip'),('Tre Flip (360 Flip)');
