-- ============================================================
-- A leader hands off only contacts they can read.
--
-- handoff_contact() lets a leader hand off contacts in their own
-- team (083). It compared the two teams with IS DISTINCT FROM, so a
-- leader with no team matched every contact with no team, including
-- one held by somebody else. contacts_select hides that contact from
-- them, but this function is SECURITY DEFINER: they could assign it to
-- themselves, read and edit it, and take it from the person who had it.
--
-- A leader with no team can now hand off only what contacts_select
-- shows them: their own contacts and the unassigned ones. A leader in
-- a team, an agent, a coordinator and a manager are unaffected, and
-- everything else in the function is unchanged.
--
-- Not additive: it replaces a live function. Apply after the PR is
-- merged into main. It changes no rows. Rolling back means running
-- the handoff_contact() definition of 20261006035538 again.
-- ============================================================

CREATE OR REPLACE FUNCTION public.handoff_contact(
  p_contact_id UUID,
  p_new_agent_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_caller_account_id UUID;
  v_caller_role org_role_enum;
  v_caller_team_id UUID;
  v_contact_account_id UUID;
  v_contact_agent_id UUID;
  v_contact_team_id UUID;
  v_target_account_id UUID;
  v_target_team_id UUID;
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

  SELECT account_id, assigned_agent_id, assigned_team_id
  INTO v_contact_account_id, v_contact_agent_id, v_contact_team_id
  FROM contacts
  WHERE id = p_contact_id;

  IF v_contact_account_id IS NULL THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = '22023';
  END IF;

  IF v_contact_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Contact is not in your account' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, team_id
  INTO v_target_account_id, v_target_team_id
  FROM profiles
  WHERE user_id = p_new_agent_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target agent not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target agent is not in your account' USING ERRCODE = '42501';
  END IF;

  -- Authority check, scoped by the caller's own role.
  IF v_caller_role = 'org_manager' THEN
    -- Unrestricted within the account.
    NULL;
  ELSIF v_caller_role = 'org_leader' THEN
    IF v_contact_team_id IS DISTINCT FROM v_caller_team_id THEN
      RAISE EXCEPTION 'Leaders can only hand off contacts within their own team'
        USING ERRCODE = '42501';
    END IF;
    IF v_caller_team_id IS NULL
       AND v_contact_agent_id IS NOT NULL
       AND v_contact_agent_id <> v_caller_id THEN
      RAISE EXCEPTION 'Leaders without a team can only hand off their own or unassigned contacts'
        USING ERRCODE = '42501';
    END IF;
    IF v_target_team_id IS DISTINCT FROM v_caller_team_id THEN
      RAISE EXCEPTION 'Leaders can only hand off to an agent within their own team'
        USING ERRCODE = '42501';
    END IF;
  ELSIF v_caller_role = 'org_agent' THEN
    IF v_contact_agent_id IS DISTINCT FROM v_caller_id THEN
      RAISE EXCEPTION 'You can only hand off contacts assigned to you'
        USING ERRCODE = '42501';
    END IF;
    IF v_target_team_id IS DISTINCT FROM v_caller_team_id THEN
      RAISE EXCEPTION 'Agents can only hand off to a teammate within their own team'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- assigned_team_id follows the new agent's own team, so the
  -- denormalized column driving RLS/routing stays consistent even
  -- when a Manager hands a contact across team boundaries.
  UPDATE contacts
  SET assigned_agent_id = p_new_agent_id,
      assigned_team_id = v_target_team_id,
      updated_at = NOW()
  WHERE id = p_contact_id;
END;
$$;
