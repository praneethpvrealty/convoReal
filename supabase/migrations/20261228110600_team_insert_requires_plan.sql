-- ============================================================
-- Creating a team needs a plan with teams.
--
-- POST /api/account/teams answers 402 when account_plan_limits.has_teams
-- is false (Starter and Solo Pro), but teams_insert asked only for an
-- owner or a leader. Either could create a team through PostgREST on any
-- plan. It never reached another workspace.
--
-- The policy now reads the same view as the route, as the same person.
-- No SECURITY DEFINER helper is needed: account_plan_limits is a
-- security_invoker view that authenticated may read, and the function
-- behind it, private.get_account_plan_limits(), already checks that the
-- caller is a member. That is also why a leader passes, although only
-- the owner can read subscriptions.
--
-- Who may create a team is unchanged. Teams that exist stay readable,
-- editable and deletable on any plan, so a downgrade takes none away.
-- No rows change.
--
-- The policy depends on the view: a later migration must replace the
-- view (CREATE OR REPLACE), because dropping it would need CASCADE and
-- take this policy with it.
--
-- Not additive: it replaces a live policy. Apply after the PR is merged
-- into main. Rolling back means running the teams_insert statement of
-- 20261005083357 again.
-- ============================================================

ALTER POLICY teams_insert ON teams
  WITH CHECK (is_account_writer(account_id, 'admin')
    AND EXISTS (
      SELECT 1 FROM account_plan_limits l
      WHERE l.account_id = teams.account_id AND l.has_teams
    ));
