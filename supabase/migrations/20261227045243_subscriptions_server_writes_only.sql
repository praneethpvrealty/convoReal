-- ============================================================
-- 20261227045243_subscriptions_server_writes_only.sql
--
-- A subscription row decides what an account may use, and its owner could
-- write it with their own session: the insert and update policies of
-- migration 073 let an owner set plan = 'agency' without paying. Every
-- writer in the app uses the service role (checkout, the Razorpay webhook,
-- upgrade, downgrade, cancel, the admin override, currency detection), so
-- the client roles lose the write privileges and keep SELECT.
--
-- subscription_events already had no client write policy. It now says which
-- account and plan a Razorpay charge belongs to, so the privilege goes too.
-- ============================================================

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON public.subscriptions FROM anon, authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON public.subscription_events FROM anon, authenticated;
