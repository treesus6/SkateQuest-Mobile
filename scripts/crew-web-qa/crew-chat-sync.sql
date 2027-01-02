create or replace function private.sync_crew_conversation_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.crew_id is not null and new.user_id is not null then
      insert into public.conversation_members(conversation_id, user_id)
      select c.id, new.user_id
      from public.conversations c
      where c.type = 'crew' and c.crew_id = new.crew_id
      on conflict (conversation_id, user_id) do nothing;
    end if;
    return new;
  end if;

  if old.crew_id is not null and old.user_id is not null then
    delete from public.conversation_members cm
    using public.conversations c
    where cm.conversation_id = c.id
      and cm.user_id = old.user_id
      and c.type = 'crew'
      and c.crew_id = old.crew_id;
  end if;
  return old;
end;
$$;
revoke all on function private.sync_crew_conversation_member() from public, anon, authenticated;
grant execute on function private.sync_crew_conversation_member() to service_role;

drop trigger if exists trg_sync_crew_conversation_member on public.crew_members;
create trigger trg_sync_crew_conversation_member
after insert or delete on public.crew_members
for each row execute function private.sync_crew_conversation_member();

