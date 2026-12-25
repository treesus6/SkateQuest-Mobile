-- Restore the existing cross-platform Crew Battles subscriptions.
-- Both tables have existing public SELECT policies and RLS enabled.
-- Do not alter privileges, policies, replica identity, or private messaging.
do $$
declare
  v_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'Missing supabase_realtime publication';
  end if;
  foreach v_table in array array['crew_battles', 'crew_battle_votes'] loop
    if not exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = v_table and c.relrowsecurity
    ) then
      raise exception 'Expected RLS-enabled table public.%', v_table;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end
$$;
