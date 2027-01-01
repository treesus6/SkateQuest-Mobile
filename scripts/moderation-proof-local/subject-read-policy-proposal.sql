-- REVIEW ONLY: alternative subject-privacy policy, never auto-apply.
-- Intended effect: only the report author and trusted moderators can read
-- a report. Subjects cannot read reporter identity, reason or notes.
-- This deliberately removes incoming reports from old clients' OR query;
-- product owner must approve that behavior or request a separate redacted
-- subject notification contract. Reporter access to notes remains unchanged.
-- Preserve INSERT/UPDATE, grants, historical data, and existing RPC signatures.
alter policy "Users can view their own reports" on public.user_reports
  using (
    reporter_id = (select auth.uid())
    or coalesce(((select auth.jwt())->'app_metadata')->>'role','') = 'admin'
  );
