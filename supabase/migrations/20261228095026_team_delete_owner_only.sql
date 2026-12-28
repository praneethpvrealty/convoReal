-- ============================================================
-- Only the owner deletes a team.
--
-- DELETE /api/account/teams/[id] and the Teams tab keep this to the
-- owner (org_manager), but teams_delete accepted 'admin', the level a
-- leader (org_leader) ranks at. So a leader calling PostgREST directly
-- could delete any team of the workspace. That leaves its members,
-- contacts and conversations without a team and deletes the routing
-- rules that send to it.
--
-- A leader is refused their own team as well, as in the route. No rows
-- change.
--
-- Not additive: it replaces a live policy. Apply after the PR is merged
-- into main. Rolling back means running the teams_delete statement of
-- 20261005083357 again.
-- ============================================================

ALTER POLICY teams_delete ON teams
  USING (is_account_writer(account_id, 'owner'));
