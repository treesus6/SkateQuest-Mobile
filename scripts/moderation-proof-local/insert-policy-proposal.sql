-- REVIEW ONLY: not an automatic migration. Validate in disposable PostgreSQL.
-- Do not apply to a hosted project without explicit approval and fresh preflight.
-- Keep the existing INSERT roles, SELECT/UPDATE policies, grants and RPC unchanged.
alter policy "Users can submit reports" on public.user_reports
  with check (
    reporter_id = (select auth.uid())
    and reporter_id <> reported_user_id
    and status = 'pending'
    and moderator_id is null
    and moderator_notes is null
    and reviewed_at is null
  );
