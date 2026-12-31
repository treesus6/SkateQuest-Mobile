-- Synthetic historical canonical schema; actual observed RLS and defaults.
create table public.changelogs(id uuid primary key default gen_random_uuid(),version text not null,title text,body text,published_at timestamptz default now());
alter table public.changelogs enable row level security;
create policy anyone_can_view_changelogs on public.changelogs for select to authenticated using (true);
grant all on public.changelogs to anon,authenticated,service_role;
notify pgrst,'reload schema';
