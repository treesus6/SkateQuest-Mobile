-- Restore the role contract consumed by existing crew screens and management RPCs.
-- The authoritative owner is crews.created_by; callers may never choose their role.
begin;
alter table public.crew_members add column role text;
update public.crew_members cm
set role = case when exists (
  select 1 from public.crews c where c.id=cm.crew_id and c.created_by=cm.user_id
) then 'owner' else 'member' end;
alter table public.crew_members
  alter column role set default 'member',
  alter column role set not null,
  add constraint crew_members_role_check check (role in ('owner','member'));

create function private.derive_crew_member_role()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.role := case when exists (
    select 1 from public.crews c where c.id=new.crew_id and c.created_by=new.user_id
  ) then 'owner' else 'member' end;
  return new;
end;
$$;
revoke all on function private.derive_crew_member_role() from public, anon, authenticated;
create trigger trg_derive_crew_member_role
before insert or update on public.crew_members
for each row execute function private.derive_crew_member_role();
commit;
