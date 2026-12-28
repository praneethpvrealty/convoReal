-- ============================================================
-- A leader changes the members of their own team only.
--
-- set_member_team() compared the chosen team with the leader's
-- profiles.team_id using <>, which is NULL, not true, when the leader
-- has no team. So a leader with no team could put any agent in any
-- team of the workspace. Taking an agent out of a team was not
-- compared with anything, for any leader.
--
-- A leader's own team is now the team that names them as its leader
-- (teams.leader_id), which is what the Teams tab goes by, or the team
-- they are in. "Set leader" does not put the leader in the team, so
-- checking profiles.team_id alone would refuse a leader the agents the
-- Teams tab offers them. The check covers both the team an agent joins
-- and the one they leave, so a leader cannot take an agent from another
-- team either; the owner moves people between teams.
--
-- teams_update let every leader edit every team, so a leader could have
-- named themselves on any team and passed that check. Now only the
-- owner, or the leader a team names, can edit it. What they may change
-- it to is the rule that applied before, so a leader can still hand
-- their own team over.
--
-- Everything else in the function is unchanged. No rows change.
--
-- Not additive: it replaces a live function and a live policy. Apply
-- after the PR is merged into main. Rolling back means running the
-- set_member_team() definition of 20261007081838 and the teams_update
-- statement of 20261005083357 again.
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_member_team(p_user_id uuid, p_team_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_caller_account_id UUID;
  v_caller_role org_role_enum;
  v_caller_team_id UUID;
  v_target_account_id UUID;
  v_target_role org_role_enum;
  v_target_team_id UUID;
  v_team_account_id UUID;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, org_role, team_id
  INTO v_caller_account_id, v_caller_role, v_caller_team_id
  FROM profiles
  WHERE user_id = v_caller_id;

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT is_account_writer(v_caller_account_id, 'agent') THEN
    RAISE EXCEPTION 'Read-only members cannot make changes.'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('org_manager', 'org_leader') THEN
    RAISE EXCEPTION 'This action requires the Org Leader role or higher'
      USING ERRCODE = '42501';
  END IF;

  SELECT account_id, org_role, team_id
  INTO v_target_account_id, v_target_role, v_target_team_id
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF p_team_id IS NOT NULL THEN
    SELECT account_id INTO v_team_account_id FROM teams WHERE id = p_team_id;
    IF v_team_account_id IS NULL THEN
      RAISE EXCEPTION 'Team not found' USING ERRCODE = '22023';
    END IF;
    IF v_team_account_id <> v_caller_account_id THEN
      RAISE EXCEPTION 'Team is not in your account' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_caller_role = 'org_leader' THEN
    IF v_target_role <> 'org_agent' THEN
      RAISE EXCEPTION 'Leaders can only manage Org Agent team membership'
        USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
         SELECT 1 FROM teams
         WHERE id IN (p_team_id, v_target_team_id)
           AND id IS DISTINCT FROM v_caller_team_id
           AND leader_id IS DISTINCT FROM v_caller_id
       ) THEN
      RAISE EXCEPTION 'Leaders can only change the members of their own team'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE profiles
  SET team_id = p_team_id
  WHERE user_id = p_user_id;
END;
$$;

ALTER POLICY teams_update ON teams
  USING (is_account_writer(account_id, 'owner')
    OR (leader_id = auth.uid() AND is_account_writer(account_id, 'agent')))
  WITH CHECK (is_account_writer(account_id, 'admin')
    OR (leader_id = auth.uid() AND is_account_writer(account_id, 'agent')));
