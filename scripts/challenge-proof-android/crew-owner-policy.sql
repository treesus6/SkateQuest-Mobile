-- REVIEW ONLY: do not apply to hosted databases without explicit approval.
-- Existing leave_crew RPC is the only safe owner exit: it refuses a populated
-- crew and deletes a solo crew atomically. Ordinary legacy self-deletes remain.
alter policy "Users can leave crews" on public.crew_members
  using (
    user_id = (select auth.uid())
    and not exists (
      select 1 from public.crews c
      where c.id = crew_members.crew_id and c.created_by = crew_members.user_id
    )
  );
