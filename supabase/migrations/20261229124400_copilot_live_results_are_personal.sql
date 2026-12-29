-- ============================================================
-- Saved Helper Live results belong to the person, not the workspace.
--
-- Both functions read their tables from the foreign keys, so the table
-- added in 20261229124300 has to be named in each:
--
--   hand_over_workspace_rows()  deleting a login would hand the member's
--                               saved results to the workspace owner.
--                               They go with the login instead.
--   account_holds_user_data()   asking the Helper something would make an
--                               otherwise empty workspace count as used,
--                               and its owner could not join a team.
--
-- Nothing else in either function changes.
--
-- Not additive: it replaces two live functions. Apply after the PR is
-- merged into main.
-- ============================================================

CREATE OR REPLACE FUNCTION public.hand_over_workspace_rows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM accounts WHERE owner_user_id = OLD.id) THEN
    RAISE EXCEPTION 'This login still owns a workspace'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  PERFORM set_config('app.deleting_login', 'on', true);

  FOR v_ref IN
    SELECT c.conrelid::regclass AS table_name, k.attname AS column_name
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_attribute k ON k.attrelid = c.conrelid AND k.attnum = c.conkey[1]
    JOIN pg_attribute t ON t.attrelid = c.conrelid
      AND t.attname = 'account_id' AND NOT t.attisdropped
    WHERE c.contype = 'f'
      AND c.confrelid = 'auth.users'::regclass
      AND c.confdeltype = 'c'
      AND r.relnamespace = 'public'::regnamespace
      AND r.relname NOT IN (
        -- Personal: goes with the login.
        'admin_plan_otp_challenges', 'agent_digest_log',
        'agent_task_digest_log', 'agent_task_digest_settings',
        'buyer_users', 'calendar_feed_tokens', 'copilot_live_results',
        'deferred_notification_deliveries', 'den_users',
        'google_calendar_connections', 'google_calendar_event_links',
        'journey_compartments', 'notification_devices', 'notifications',
        'oauth_authorization_codes', 'oauth_grants', 'profiles',
        'whatsapp_reply_bridges',
        -- Handed over below, each with a unique key to respect.
        'message_templates', 'requirement_account_shares'
      )
  LOOP
    EXECUTE format(
      'UPDATE %1$s t SET %2$I = a.owner_user_id FROM accounts a
       WHERE t.%2$I = $1 AND a.id = t.account_id AND a.owner_user_id <> $1',
      v_ref.table_name, v_ref.column_name
    ) USING OLD.id;
  END LOOP;

  -- Templates are unique per (user_id, name, language), so the owner and
  -- a member can each hold a copy of one Meta template. The copy Meta
  -- knows wins over the owner's unsent draft of the same name, which
  -- Meta would refuse. Otherwise the owner takes the member's copy, or
  -- the first teammate who does not hold that name. A copy everyone
  -- already holds goes with the login.
  DELETE FROM message_templates o
  USING message_templates t, accounts a
  WHERE t.user_id = OLD.id
    AND a.id = t.account_id
    AND a.owner_user_id <> OLD.id
    AND o.user_id = a.owner_user_id
    AND o.account_id = t.account_id
    AND o.name = t.name
    AND o.language = t.language
    AND o.meta_template_id IS NULL
    AND t.meta_template_id IS NOT NULL;

  UPDATE message_templates t
  SET user_id = holder.user_id
  FROM message_templates s
  JOIN accounts a ON a.id = s.account_id
  CROSS JOIN LATERAL (
    SELECT p.user_id
    FROM profiles p
    WHERE p.account_id = s.account_id
      AND p.user_id <> OLD.id
      AND NOT EXISTS (
        SELECT 1 FROM message_templates o
        WHERE o.user_id = p.user_id
          AND o.name = s.name
          AND o.language = s.language
      )
    ORDER BY (p.user_id = a.owner_user_id) DESC, p.created_at, p.user_id
    LIMIT 1
  ) holder
  WHERE t.id = s.id
    AND s.user_id = OLD.id;

  -- A requirement shared with the person is the sending workspace's
  -- record, and the listings offered back hang off it. It passes to the
  -- owner of the workspace it was sent to. An owner who was sent the
  -- same requirement keeps one copy, with both sets of listings.
  UPDATE requirement_account_shares s
  SET recipient_user_id = a.owner_user_id
  FROM accounts a
  WHERE s.recipient_user_id = OLD.id
    AND a.id = s.recipient_account_id
    AND a.owner_user_id <> OLD.id
    AND NOT EXISTS (
      SELECT 1 FROM requirement_account_shares o
      WHERE o.account_id = s.account_id
        AND o.contact_id = s.contact_id
        AND o.recipient_user_id = a.owner_user_id
    );

  UPDATE requirement_account_share_responses r
  SET share_id = o.id
  FROM requirement_account_shares s
  JOIN accounts a ON a.id = s.recipient_account_id
  JOIN requirement_account_shares o
    ON o.account_id = s.account_id
   AND o.contact_id = s.contact_id
   AND o.recipient_user_id = a.owner_user_id
  WHERE s.recipient_user_id = OLD.id
    AND a.owner_user_id <> OLD.id
    AND r.share_id = s.id
    AND NOT EXISTS (
      SELECT 1 FROM requirement_account_share_responses held
      WHERE held.share_id = o.id AND held.property_id = r.property_id
    );

  UPDATE requirement_account_shares o
  SET status = 'responded',
      responded_at = COALESCE(o.responded_at, s.responded_at)
  FROM requirement_account_shares s
  JOIN accounts a ON a.id = s.recipient_account_id
  WHERE s.recipient_user_id = OLD.id
    AND a.owner_user_id <> OLD.id
    AND s.status = 'responded'
    AND o.account_id = s.account_id
    AND o.contact_id = s.contact_id
    AND o.recipient_user_id = a.owner_user_id
    AND o.status <> 'responded';

  -- routing_rules cascades from profiles. The rule stays without an
  -- agent, and the routing engine passes over it to the next match.
  UPDATE routing_rules
  SET target_agent_id = NULL
  WHERE target_agent_id = OLD.id;

  RETURN OLD;
END;
$$;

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
        'agent_task_digest_log', 'copilot_events', 'copilot_live_results',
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
