-- Existing native fixture already provides profiles, users, crews, members, spots.
ALTER TABLE public.crews ADD COLUMN IF NOT EXISTS color_hex text DEFAULT '#FF0000', ADD COLUMN IF NOT EXISTS color text DEFAULT '#FF0000', ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
create table crew_battles(id uuid primary key default gen_random_uuid(),crew_a_id uuid not null references crews(id) on delete cascade,crew_b_id uuid not null references crews(id) on delete cascade,spot_id uuid references skate_spots(id) on delete set null,trick_name text not null,votes_a int default 0,votes_b int default 0,ends_at timestamptz not null,winner_crew_id uuid references crews(id) on delete set null,status text not null default 'active' check(status in ('active','completed')),created_at timestamptz default now(),created_by uuid constraint crew_battles_created_by_fkey references public.users(id) on delete set null,reward_xp int not null default 500 check(reward_xp=500),completed_at timestamptz,xp_awarded_at timestamptz,check(crew_a_id<>crew_b_id));
create table crew_battle_votes(id uuid primary key default gen_random_uuid(),battle_id uuid not null references crew_battles(id) on delete cascade,user_id uuid not null constraint crew_battle_votes_user_id_fkey references public.users(id) on delete cascade,crew_voted text not null check(crew_voted in ('a','b')),created_at timestamptz default now(),unique(battle_id,user_id));
alter table crew_battles enable row level security;
alter table crew_battle_votes enable row level security;
grant select on crew_battles,crew_battle_votes to authenticated,anon;
create policy crew_battles_public_select on crew_battles for select using(true);
create policy crew_battle_votes_public_select on crew_battle_votes for select using(true);
revoke all on public.crew_battles,public.crew_battle_votes from public,anon,authenticated;
grant select on public.crew_battles,public.crew_battle_votes to anon,authenticated;
grant select,insert,update,delete on public.crew_battles,public.crew_battle_votes to service_role;
alter publication supabase_realtime add table public.crew_battles,public.crew_battle_votes;
