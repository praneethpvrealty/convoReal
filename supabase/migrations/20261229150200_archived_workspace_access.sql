-- An archived workspace is closed to its members in the database as well as in the API (SAF-006).
-- Not additive: replaces live functions and policies. Apply after the pull request merges.

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    JOIN accounts a ON a.id = p.account_id AND a.status = 'active'
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE min_role
          WHEN 'owner'       THEN 4
          WHEN 'admin'       THEN 3
          WHEN 'coordinator' THEN 2
          WHEN 'agent'       THEN 2
          WHEN 'viewer'      THEN 1
        END
      <=
        CASE p.org_role
          WHEN 'org_manager'     THEN 4
          WHEN 'org_leader'      THEN 3
          WHEN 'org_coordinator' THEN 2
          WHEN 'org_agent'       THEN 2
        END
  );
$$;

CREATE OR REPLACE FUNCTION public.member_account_ids(
  min_role account_role_enum DEFAULT 'viewer'
)
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.account_id
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id AND a.status = 'active'
  WHERE p.user_id = auth.uid()
    AND CASE min_role
          WHEN 'owner'       THEN 4
          WHEN 'admin'       THEN 3
          WHEN 'coordinator' THEN 2
          WHEN 'agent'       THEN 2
          WHEN 'viewer'      THEN 1
        END
      <=
        CASE p.org_role
          WHEN 'org_manager'     THEN 4
          WHEN 'org_leader'      THEN 3
          WHEN 'org_coordinator' THEN 2
          WHEN 'org_agent'       THEN 2
        END;
$$;

-- The owner of an archived workspace can still delete it, which moves its members out first,
-- so this checks read-only directly instead of through is_account_writer().
CREATE OR REPLACE FUNCTION public.remove_account_member(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.user_id = auth.uid() AND p.is_read_only
  ) THEN
    RAISE EXCEPTION 'Read-only members cannot make changes.'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner',
      is_read_only = FALSE,
      team_id = NULL
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

-- A member still reads their own workspace row, which is how the app says it is archived.
ALTER POLICY accounts_select ON public.accounts
  USING (id IN (
    SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())
  ));

ALTER POLICY contacts_delete ON public.contacts
  USING (
    public.is_account_writer(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = (SELECT auth.uid())
        AND p.account_id = contacts.account_id
        AND p.is_read_only IS NOT TRUE
        AND (p.org_role = 'org_manager' OR contacts.user_id = (SELECT auth.uid()))
    )
  );

-- These seven asked profiles directly, so an archived workspace's members could still read them.
ALTER POLICY "Members can view own account digest log" ON public.agent_digest_log
  USING (account_id IN (SELECT public.member_account_ids()));
ALTER POLICY "Members can view own account reminder log" ON public.appointment_reminder_log
  USING (account_id IN (SELECT public.member_account_ids()));
ALTER POLICY portal_accounts_select ON public.portal_accounts
  USING (account_id IN (SELECT public.member_account_ids()));
ALTER POLICY portal_import_items_select ON public.portal_import_items
  USING (account_id IN (SELECT public.member_account_ids()));
ALTER POLICY "Authenticated users can read their account doc requests" ON public.property_document_requests
  USING (account_id IN (SELECT public.member_account_ids()));
ALTER POLICY "Users can view own razorpay orders" ON public.razorpay_orders
  USING (account_id IN (SELECT public.member_account_ids()));
ALTER POLICY "Account members can view own sandbox mappings" ON public.sandbox_sender_mappings
  USING (account_id IN (SELECT public.member_account_ids()));

CREATE OR REPLACE FUNCTION public.guard_account_archive()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND (
    OLD.status = 'archived'
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
    OR NEW.archived_by IS DISTINCT FROM OLD.archived_by
  ) THEN
    RAISE EXCEPTION 'Only ConvoReal can archive or restore a workspace'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER accounts_archive_guard
  BEFORE UPDATE ON public.accounts FOR EACH ROW
  EXECUTE FUNCTION public.guard_account_archive();
