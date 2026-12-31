-- Disposable local Supabase only: relevant production column/policy projections, no reward triggers or user data.
create schema if not exists private;
revoke all on schema private from public,anon;
grant usage on schema private to authenticated;
create table public.profiles(id uuid primary key references auth.users(id),is_public boolean);
create table public.blocked_users(id uuid primary key default gen_random_uuid(),user_id uuid references public.profiles(id) on delete cascade,blocked_user_id uuid references public.profiles(id) on delete cascade,blocked_at timestamp default now(),unique(user_id,blocked_user_id));
create table public.live_checkins(id uuid primary key default gen_random_uuid(),user_id uuid references public.profiles(id) on delete cascade,park_id uuid,park_name text,latitude double precision,longitude double precision,message text,expires_at timestamptz default now()+interval '4 hours',created_at timestamptz default now(),stance text);
alter table public.profiles enable row level security;
alter table public.blocked_users enable row level security;
alter table public.live_checkins enable row level security;
revoke all on public.profiles,public.blocked_users,public.live_checkins from public,anon,authenticated;
grant select,insert,update,delete on public.profiles,public.blocked_users to anon,authenticated,service_role;
grant select on public.live_checkins to anon,authenticated;
grant select,insert,update,delete on public.live_checkins to service_role;
create policy "Public profiles are viewable by everyone" on public.profiles for select using (is_public = true or (select auth.uid()) = id);
create policy "Profiles insert" on public.profiles for insert to authenticated with check ((select auth.uid())=id);
create policy "Users can update own profile" on public.profiles for update using ((select auth.uid())=id);
create policy "Enable read access for all users" on public.blocked_users for select using(true);
create policy anyone_can_view_checkins on public.live_checkins for select to authenticated using(true);

-- Exact legacy view shape and security_invoker option from the read-only hosted catalog.
-- Project its current DML privileges; the underlying table grants/RLS must still deny writes.
create view public.check_ins with (security_invoker = true) as
select id, park_id as spot_id, user_id, latitude, longitude, created_at
from public.live_checkins;
grant select, insert, update, delete on public.check_ins to anon,authenticated;
