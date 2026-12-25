-- Isolated staging schema slice: synthetic rows only; never apply to production.
-- Relevant columns, constraints and policies mirror the production metadata.
create schema if not exists private;
create table public.profiles (
 id uuid primary key references auth.users(id), username text not null unique,
 xp integer default 0, level integer default 1, parks_visited integer default 0,
 challenges_completed integer default 0, tricks_landed integer default 0,
 total_sessions integer default 0, total_hours_skated numeric default 0,
 unlocked_tricks text[] default '{}', completed_challenges text[] default '{}',
 battle_pass_level integer default 1,battle_pass_xp integer default 0,charity_points integer default 0,
 current_streak integer default 0,longest_streak integer default 0,last_active_date date,
 daily_streak integer default 0,last_daily_challenge date, account_verified bool default false,
 is_minor bool default false,parental_consent_given bool default false,birthdate date,
 updated_at timestamptz default now()
);
create table public.skate_activity_sessions(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles(id),
 spot_id uuid,spot_name text,started_at timestamptz not null default now(),ended_at timestamptz,
 duration_minutes integer,trick_count integer not null default 0,xp_awarded integer not null default 0,
 status text not null default 'active' check(status in ('active','completed','cancelled')),
 created_at timestamptz not null default now(),paused_total_seconds integer not null default 0,paused_at timestamptz
);
create unique index one_active_session_fixture on skate_activity_sessions(user_id) where status='active';
create table public.skate_session_tricks(id uuid primary key default gen_random_uuid(),session_id uuid not null references skate_activity_sessions(id),user_id uuid not null references profiles(id),logged_at timestamptz not null default now());
create table public.achievements(id uuid primary key default gen_random_uuid(),name text not null,description text not null,category text not null,icon text,xp_reward integer,rarity text,requirement_type text not null,requirement_value integer not null,created_at timestamp default now(),tier integer not null default 1);
create table public.user_achievements(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),achievement_id uuid references achievements(id),unlocked_at timestamp,unique(user_id,achievement_id));
create table public.xp_reward_ledger(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id),reward_key text not null,source text not null,xp_amount integer not null check(xp_amount between 1 and 500),created_at timestamptz not null default now(),applied_at timestamptz,unique(user_id,reward_key));
create table public.media(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),type text,caption text,trick_name text);
create table public.activity_feed(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id),activity_type text not null,title text not null,description text,xp_earned integer not null default 0,media_id uuid references media(id),created_at timestamptz not null default now());
create table public.spot_claims(user_id uuid,spot_id uuid,expires_at timestamptz);
create table public.clip_votes(user_id uuid);
create table public.crew_members(user_id uuid,crew_id uuid);
create table public.crews(id uuid primary key,created_by uuid);

-- Restrict user-accessible state exactly at the critical write/read boundary.
alter table profiles enable row level security;
alter table skate_activity_sessions enable row level security;
alter table skate_session_tricks enable row level security;
alter table achievements enable row level security;
alter table user_achievements enable row level security;
alter table xp_reward_ledger enable row level security;
alter table activity_feed enable row level security;
alter table media enable row level security;
revoke all on skate_activity_sessions,skate_session_tricks,xp_reward_ledger,user_achievements from anon,authenticated;
grant select on profiles,skate_activity_sessions,skate_session_tricks,achievements,user_achievements,activity_feed to authenticated;
grant insert,update,delete on user_achievements to authenticated;
create policy "Users view own skate activity sessions" on skate_activity_sessions for select to authenticated using (auth.uid()=user_id);
create policy "Read own session tricks" on skate_session_tricks for select to authenticated using(auth.uid()=user_id);
create policy "Read own profile" on profiles for select to authenticated using(auth.uid()=id);
create policy "Read achievements" on achievements for select to authenticated using(true);
create policy "Users can view all achievements" on user_achievements for select using(true);
create policy "System can insert user achievements" on user_achievements for insert to authenticated with check(user_id=auth.uid());
create policy "Users can update their own achievements" on user_achievements for update to authenticated using(user_id=auth.uid());
create policy "Read own feed" on activity_feed for select to authenticated using(auth.uid()=user_id);

insert into achievements(name,description,category,requirement_type,requirement_value,xp_reward) values
 ('First Session','Fixture first session','session','session_count',1,50),
 ('Rookie','Fixture first session','session','sessions_completed',1,50),
 ('Marathon Skater','Fixture marathon','session','session_duration',240,200),
 ('Regular','Fixture regular','session','sessions_completed',10,200);
-- Local fixture administrator only (test data setup and four-hour clock simulation).
grant all on profiles,skate_activity_sessions,skate_session_tricks,achievements,user_achievements,xp_reward_ledger,activity_feed,media,spot_claims,clip_votes,crew_members,crews to service_role;

-- Canonical streak dependencies: minimal isolated fixture schema only.
create table public.challenge_submissions(user_id uuid,status text,approved_at timestamptz);
create table public.bounty_submissions(user_id uuid,status text,approved_at timestamptz);
create table public.spot_claim_submissions(user_id uuid,status text,reviewed_at timestamptz);
create table public.bingo_cell_submissions(user_id uuid,status text,reviewed_at timestamptz);
alter table public.challenge_submissions enable row level security;
alter table public.bounty_submissions enable row level security;
alter table public.spot_claim_submissions enable row level security;
alter table public.bingo_cell_submissions enable row level security;
revoke all on public.challenge_submissions,public.bounty_submissions,public.spot_claim_submissions,public.bingo_cell_submissions from public,anon,authenticated;
grant all on public.challenge_submissions,public.bounty_submissions,public.spot_claim_submissions,public.bingo_cell_submissions to service_role;
-- The 7-day achievement already exists live; add to isolated smoke test catalog.
insert into public.achievements(name,description,category,requirement_type,requirement_value,xp_reward)
values ('On Fire','Verified streak fixture','progression','streak_days',7,300);
