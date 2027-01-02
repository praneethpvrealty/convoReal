-- Deletes one E2E test workspace, or refuses. Not used by the app.
--
-- The E2E scripts check a workspace and delete it in separate requests,
-- so a member joining or a WhatsApp number being connected in between is
-- lost with it. Here the account row is locked first. Every table checked
-- below has a foreign key to it, so a new row there needs a lock on the
-- same account: one already in progress is waited for and then seen by the
-- checks, and a later one waits and then fails because the account is gone.
--
-- Only the two identities the E2E scripts create are accepted. They are
-- written here, not passed in, so no caller can aim this at another
-- workspace. The login itself is left to the Auth admin API.

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'profiles', 'account_invitations', 'whatsapp_config',
    'subscriptions', 'subscription_events', 'credit_transactions'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f'
        AND c.convalidated
        AND c.conrelid = format('public.%I', v_table)::regclass
        AND c.confrelid = 'public.accounts'::regclass
        AND cardinality(c.conkey) = 1
        AND a.attname = 'account_id'
    ) THEN
      RAISE EXCEPTION '%.account_id has no foreign key to accounts, so locking the account would not hold it', v_table;
    END IF;
  END LOOP;

  IF NOT has_table_privilege(current_user, 'auth.users', 'SELECT')
     OR NOT has_table_privilege(current_user, 'auth.users', 'UPDATE') THEN
    RAISE EXCEPTION '% cannot lock rows in auth.users', current_user;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.delete_e2e_test_workspace(
  p_account_id UUID,
  p_user_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET lock_timeout = '5s'
AS $$
DECLARE
  v_login RECORD;
  v_account RECORD;
  v_label TEXT;
BEGIN
  IF p_account_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'A workspace and a login are required';
  END IF;
  -- Under a stricter level the checks would read a snapshot taken before
  -- the lock, and miss what was committed while waiting for it.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Read committed isolation is required';
  END IF;

  SELECT
    lower(COALESCE(u.email, '')) AS email,
    regexp_replace(COALESCE(u.phone, ''), '\D', '', 'g') AS phone,
    COALESCE(u.raw_user_meta_data->>'full_name', '') AS name,
    COALESCE(u.raw_user_meta_data->>'beta_invite', '') AS invite
  INTO v_login
  FROM auth.users u
  WHERE u.id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The login does not exist';
  END IF;

  v_label := substring(
    v_login.email
    FROM '^inventory-([ab])-[0-9]+-[0-9a-f]{8}@convoreal-test\.invalid$'
  );
  IF NOT (
    (
      v_login.email = 'claude-e2e-harness@convoreal.com'
      AND v_login.phone = '919000000001'
      AND v_login.name = 'Claude E2E'
      AND v_login.invite LIKE 'e2e-%'
    ) OR (
      v_label IS NOT NULL
      AND v_login.phone ~ (
        CASE v_label WHEN 'a' THEN '^919910' ELSE '^919920' END || '[0-9]{6}$'
      )
      AND v_login.name = 'Inventory Agent ' || upper(v_label)
      AND v_login.invite LIKE 'e2e-inventory-' || v_label || '-%'
    )
  ) THEN
    RAISE EXCEPTION 'The login is not an E2E test login';
  END IF;

  SELECT a.name, a.owner_user_id, a.beta_invite_id
  INTO v_account
  FROM public.accounts a
  WHERE a.id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The workspace does not exist';
  END IF;
  IF v_account.owner_user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'The login does not own the workspace';
  END IF;
  IF v_account.name IS DISTINCT FROM v_login.name THEN
    RAISE EXCEPTION 'The workspace does not have the test name';
  END IF;
  -- The invite row is removed by later test runs, which clears this.
  IF EXISTS (
    SELECT 1 FROM public.beta_invites b
    WHERE b.id = v_account.beta_invite_id AND b.code NOT LIKE 'e2e-%'
  ) THEN
    RAISE EXCEPTION 'The workspace was not created with a test invite';
  END IF;

  -- A change to a plan row does not touch the account, so hold it too.
  PERFORM 1 FROM public.subscriptions s
  WHERE s.account_id = p_account_id
  FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.account_id = p_account_id AND p.user_id = p_user_id
  ) OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE (p.account_id = p_account_id AND p.user_id <> p_user_id)
       OR (p.user_id = p_user_id AND p.account_id <> p_account_id)
  ) THEN
    RAISE EXCEPTION 'The login is not the only member of only this workspace';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.accounts a
    WHERE a.owner_user_id = p_user_id AND a.id <> p_account_id
  ) THEN
    RAISE EXCEPTION 'The login owns another workspace';
  END IF;
  IF EXISTS (SELECT 1 FROM public.den_users d WHERE d.auth_user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.buyer_users b WHERE b.auth_user_id = p_user_id)
  THEN
    RAISE EXCEPTION 'The login is also a portal user';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.account_invitations i
    WHERE i.account_id = p_account_id AND i.accepted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The workspace has an open team invitation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.whatsapp_config w WHERE w.account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'The workspace has a WhatsApp number connected';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.workspace_razorpay_subscriptions(p_account_id)
  ) OR EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.account_id = p_account_id
      AND (s.razorpay_subscription_id IS NOT NULL OR s.razorpay_customer_id IS NOT NULL)
  ) OR EXISTS (
    SELECT 1 FROM public.credit_transactions c
    WHERE c.account_id = p_account_id
      AND (c.gateway_order_id IS NOT NULL OR c.gateway_payment_id IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'The workspace has real billing';
  END IF;

  DELETE FROM public.accounts a WHERE a.id = p_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The workspace was not deleted';
  END IF;
  RETURN p_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_e2e_test_workspace(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_e2e_test_workspace(UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.delete_e2e_test_workspace(UUID, UUID) IS
  'Locks, checks and deletes one E2E test workspace in one transaction. Accepts only the identities the E2E scripts create. Not used by the app.';
