-- Disposable fixture extension, adapted from #481 minimal Auth fixture to existing native schema.
alter table public.crews alter column id set default gen_random_uuid(), add column description text, add column created_by uuid, add column member_count integer default 0, add column total_xp integer default 0;
alter table public.crews add unique(name);
    create table public.crew_members(id uuid primary key default gen_random_uuid(),crew_id uuid references public.crews(id) on delete cascade,user_id uuid references public.profiles(id),joined_at timestamptz default now(),unique(crew_id,user_id));
    create table public.conversations(id uuid primary key,crew_id uuid references public.crews(id) on delete cascade,type text);
    create table public.conversation_members(conversation_id uuid references public.conversations(id) on delete cascade,user_id uuid references public.profiles(id),unique(conversation_id,user_id));
    alter table public.crew_members enable row level security;
    create policy "Anyone can view crew members" on public.crew_members for select using(true);
    create policy "Users can join crews as themselves" on public.crew_members for insert to authenticated with check(user_id=auth.uid());
    create policy "Users can leave crews" on public.crew_members for delete to authenticated using(user_id=auth.uid());
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
grant select,delete on public.crews to anon,authenticated;
grant select,insert,update,delete on public.crew_members to anon,authenticated;
grant all on public.crew_members,public.conversations,public.conversation_members to service_role;
