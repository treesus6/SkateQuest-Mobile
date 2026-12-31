-- Disposable fixture only: observed production canonical table and RLS.
create table public.changelogs(id uuid primary key default gen_random_uuid(), version text not null, title text, body text, published_at timestamptz default now());
alter table public.changelogs enable row level security;
create policy anyone_can_view_changelogs on public.changelogs for select to authenticated using (true);
-- Hosted default table privileges; RLS still denies ordinary writes.
grant all on public.changelogs to anon,authenticated,service_role;
notify pgrst,'reload schema';
