-- Disposable test projections for other vote-category counts and the real feed shape. No production.
create table public.spot_claim_submission_votes(user_id uuid);
create table public.bingo_cell_submission_votes(user_id uuid);
create table public.activity_feed(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  activity_type text not null,title text not null,description text,
  xp_earned integer not null default 0,media_id uuid references public.media(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.activity_feed enable row level security;
grant select on public.activity_feed to service_role;
