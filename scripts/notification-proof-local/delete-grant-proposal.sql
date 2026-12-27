-- Production ACL verified: authenticated DELETE false; anon DELETE false.
-- Existing RLS enabled and the authenticated-only owner DELETE policy remains unchanged.
-- Run as an authorized migration only after the isolated validation/review gate.
GRANT DELETE ON TABLE public.notifications TO authenticated;
