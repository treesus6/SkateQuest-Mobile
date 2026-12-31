-- REVIEW ONLY; disposable QA emergency fallback, NOT a production migration.
-- If the helper cannot safely evaluate visibility, keep own history/status
-- readable while hiding all shared presence. Reapply the reviewed policy once
-- the cause is resolved. Never restore a known permissive/incoming-block leak.
alter policy anyone_can_view_checkins on public.live_checkins
  using (user_id = (select auth.uid()));
alter policy skating_now_read on public.skating_now
  using (user_id = (select auth.uid()));
