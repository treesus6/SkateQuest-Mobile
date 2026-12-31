-- Only the additional local fixture objects needed by exact #480 migration.
revoke all on schema private from public,anon;
grant usage on schema private to authenticated;
create table public.blocked_users(id uuid primary key default gen_random_uuid(),user_id uuid references public.profiles(id) on delete cascade,blocked_user_id uuid references public.profiles(id) on delete cascade,blocked_at timestamp default now(),unique(user_id,blocked_user_id));
alter table public.blocked_users enable row level security;
create policy "Enable read access for all users" on public.blocked_users for select using(true);
grant select on public.blocked_users to authenticated;
grant all on public.blocked_users to service_role;
