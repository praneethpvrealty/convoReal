-- ============================================================
-- A viewer who is promoted from the Teams tab can write.
--
-- 20261227064048 fixed this for set_member_role(). The Teams tab
-- changes a role through set_member_org_role(), which still left
-- profiles.is_read_only set: a viewer made Leader showed the new role,
-- but is_account_writer() refused every write it allows, and they
-- stayed read-only when changed back to Agent.
--
-- set_member_org_role() now clears the flag when the member is a
-- viewer and their role changes. A viewer is stored as org_agent, so
-- asking for org_agent changes nothing and they stay a viewer. Anyone
-- else keeps the flag they have, so a member already stored as a
-- read-only agent or admin gains nothing here.
--
-- Who may call the function, and on whom, is unchanged.
--
-- Not additive: it replaces a live function. Apply after the PR is
-- merged into main.
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_member_org_role(p_user_id uuid, p_new_role org_role_enum)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role org_role_enum;
  v_target_account_id UUID;
  v_target_role org_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, org_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT is_account_writer(v_caller_account_id, 'agent') THEN
    RAISE EXCEPTION 'Read-only members cannot make changes.'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'org_manager' THEN
    RAISE EXCEPTION 'This action requires the Org Manager role'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, org_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'org_manager' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to change the Manager'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'org_manager' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to Manager'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET org_role = p_new_role,
      is_read_only = CASE
        WHEN account_role = 'viewer' AND org_role <> p_new_role THEN FALSE
        ELSE is_read_only
      END
  WHERE user_id = p_user_id;
END;
$$;
