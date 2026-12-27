-- ============================================================
-- Let a person whose workspace holds only system-seeded rows accept a
-- team invitation.
--
-- Every new account gets default reminder templates from an AFTER
-- INSERT trigger (migration 146), and redeem_invitation() (migration
-- 019) counted any message_templates row as the caller's own data, so
-- it refused every email sign-up.
--
-- That refusal was also the only thing keeping the function from
-- deleting a real workspace: it ends with DELETE FROM accounts, which
-- cascades to about 170 tables, while its data check named eleven and
-- missed properties, to-dos, appointments and other members. So the
-- check is replaced rather than relaxed. account_holds_user_data()
-- reads every foreign key to accounts from the catalogue and treats a
-- row in any of them as user data, except:
--
--   - logs and device registrations the system writes on its own;
--   - rows seeded by the system and left untouched: templates created
--     in the same transaction as the account, marketplace flow drafts,
--     the default pipeline and the journey stages mirroring it, a
--     Starter subscription, and a wallet without purchased credits.
--
-- A table added later counts as user data until it is listed here, so a
-- missed update refuses an invitation instead of deleting rows.
--
-- redeem_invitation() also locks the caller's old account, so nothing
-- can be added to it between the check and the delete, and refuses when
-- the account has other members. It moves the caller's push devices to
-- the new account, because the delete would otherwise take them.
--
-- Not additive: it replaces a live function. Apply after the PR is
-- merged into main.
-- ============================================================

CREATE OR REPLACE FUNCTION public.account_holds_user_data(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_created_at TIMESTAMPTZ;
  v_ref RECORD;
  v_found BOOLEAN;
BEGIN
  SELECT created_at INTO v_created_at FROM accounts WHERE id = p_account_id;

  SELECT EXISTS (
    SELECT 1 FROM message_templates t
    WHERE t.account_id = p_account_id
      AND (t.created_at IS DISTINCT FROM v_created_at
           OR t.updated_at IS DISTINCT FROM t.created_at)
    UNION ALL
    SELECT 1 FROM flows f
    WHERE f.account_id = p_account_id
      AND (f.updated_at <> f.created_at
           OR NOT EXISTS (
             SELECT 1 FROM account_marketplace_items i
             WHERE i.flow_id = f.id AND i.account_id = p_account_id
           ))
    UNION ALL
    SELECT 1 FROM account_marketplace_items i
    WHERE i.account_id = p_account_id
      AND (i.status <> 'provisioned' OR i.razorpay_order_id IS NOT NULL)
    UNION ALL
    -- Mirrors SPEC_DEFAULT_STAGES in src/lib/pipelines/default-stages.ts.
    SELECT 1 FROM pipelines p
    WHERE p.account_id = p_account_id
      AND (p.name <> 'Real Estate Pipeline'
           OR (
             SELECT array_agg(concat_ws('|', s.name, s.color, s.stage_type) ORDER BY s.position)
             FROM pipeline_stages s
             WHERE s.pipeline_id = p.id
           ) IS DISTINCT FROM ARRAY[
             'Enquiry → Shortlist|#3b82f6|open',
             'Shortlisted → Visit|#eab308|open',
             'Finalised → Owner''s meeting|#f97316|open',
             'Owner''s meeting → Negotiation|#8b5cf6|open',
             'Deal confirmed → Due diligence|#06b6d4|committed',
             'Legal done → Agreement/Registration|#14b8a6|committed',
             'Registered → Brokerage|#f59e0b|brokerage_pending',
             'Brokerage paid / Closed|#16a34a|brokerage_paid',
             'Closed Lost|#ef4444|lost'
           ])
    UNION ALL
    SELECT 1 FROM journey_stages j
    WHERE j.account_id = p_account_id
      AND NOT EXISTS (
        SELECT 1 FROM pipeline_stages s
        WHERE s.id = j.pipeline_stage_id AND s.name = j.name
      )
    UNION ALL
    SELECT 1 FROM subscriptions s
    WHERE s.account_id = p_account_id
      AND (s.plan <> 'starter'
           OR s.pending_plan IS NOT NULL
           OR s.razorpay_subscription_id IS NOT NULL)
    UNION ALL
    SELECT 1 FROM credit_wallets w
    WHERE w.account_id = p_account_id AND w.purchased_credits > 0
    UNION ALL
    SELECT 1 FROM credit_transactions c
    WHERE (c.account_id = p_account_id AND c.type = 'purchase')
       OR c.related_account_id = p_account_id
  ) INTO v_found;

  IF v_found THEN
    RETURN TRUE;
  END IF;

  FOR v_ref IN
    SELECT c.conrelid::regclass AS table_name, a.attname AS column_name
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND c.confrelid = 'public.accounts'::regclass
      AND c.confdeltype <> 'n'
      AND r.relname NOT IN (
        'message_templates', 'flows', 'account_marketplace_items',
        'pipelines', 'journey_stages', 'subscriptions',
        'credit_wallets', 'credit_transactions',
        'profiles', 'notifications', 'notification_devices',
        'agent_task_digest_log', 'copilot_events',
        'copilot_unmet_requests', 'showcase_events'
      )
  LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)',
      v_ref.table_name, v_ref.column_name
    ) INTO v_found USING p_account_id;
    IF v_found THEN
      RETURN TRUE;
    END IF;
  END LOOP;

  RETURN FALSE;
END;
$$;

ALTER FUNCTION public.account_holds_user_data(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.account_holds_user_data(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_holds_user_data(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id AND user_id <> v_caller_id
  ) THEN
    RAISE EXCEPTION 'Your account has other members; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  IF account_holds_user_data(v_old_account_id) THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  UPDATE notification_devices
  SET account_id = v_inv.account_id
  WHERE user_id = v_caller_id AND account_id = v_old_account_id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;
