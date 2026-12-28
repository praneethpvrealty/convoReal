-- ============================================================
-- 20261227100200_login_delete_keeps_workspace_rows.sql
-- Deleting a login leaves the workspace's rows in the workspace.
--
-- 39 foreign keys to auth.users are ON DELETE CASCADE, 22 of them on
-- tables that belong to the workspace: contacts, deals, conversations,
-- pipelines, whatsapp_config and so on. A member who deleted their own
-- login took every such row they had created with them.
--
-- 1. A BEFORE DELETE trigger on auth.users hands those rows to the
--    owner of the account each row is in, inside the transaction that
--    deletes the login. It reads the account from the row and not from
--    the person's profile, so it also covers someone who was moved to
--    another workspace earlier, and every way a login is deleted. If
--    anything refuses the delete, nothing has moved.
--
--    The keys are read from the catalogue. A table added later is
--    handed over unless it is listed below as personal, so a missed
--    update keeps a row instead of deleting it.
--
-- 2. The records that never change refused ON DELETE SET NULL on their
--    author, so a login that had moved a deal, published a deal update
--    or raised an invoice could not be deleted at all. Each now accepts
--    that one change: the author cleared, nothing else touched, and the
--    author really gone.
--
-- 3. listing_feedback_stamp_source() read the same SET NULL as a write
--    by the client and turned an agent's mark into the client's own
--    answer. It now leaves the source alone.
--
-- 4. update_updated_at_column() leaves updated_at alone while a login is
--    being deleted. Won deals and closed conversations are reported by
--    it, and a contact newer than its extracted preferences is read
--    again by the AI.
--
-- 5. journey_items_set_updated_at() names the journey_items type and had
--    no search_path. Supabase Auth deletes a login with a search_path of
--    auth only, so clearing the author of a journey item failed and the
--    login of anyone who had created one could not be deleted. It now
--    sets its search_path, and leaves updated_at alone like the function
--    above: closing nudges read it as the last activity on the item.
--
-- 6. A login that still owns a workspace is not deleted. Migration 017
--    declares accounts.owner_user_id ON DELETE RESTRICT, but production
--    has it as ON DELETE CASCADE, so deleting an owner's login from the
--    owner portal deleted the whole workspace. Until now the records in
--    2 stopped that for some workspaces by accident. The trigger refuses
--    it whatever the key says; the supported ways to delete a workspace
--    delete the accounts row first.
--
-- Not additive: it replaces live functions. It works with the code
-- before and after this change.
-- ============================================================

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('app.deleting_login', true) = 'on' THEN
    NEW.updated_at = OLD.updated_at;
  ELSE
    NEW.updated_at = NOW();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.journey_items_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old journey_items;
  v_new journey_items;
BEGIN
  IF current_setting('app.deleting_login', true) = 'on' THEN
    NEW.updated_at := OLD.updated_at;
    RETURN NEW;
  END IF;
  v_old := OLD;
  v_new := NEW;
  v_old.lead_interest := NULL;
  v_old.lead_interest_at := NULL;
  v_new.lead_interest := NULL;
  v_new.lead_interest_at := NULL;
  IF v_new IS NOT DISTINCT FROM v_old
     AND (NEW.lead_interest, NEW.lead_interest_at)
         IS DISTINCT FROM (OLD.lead_interest, OLD.lead_interest_at) THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.journey_items_set_updated_at() IS
  'BEFORE UPDATE on journey_items: bumps updated_at for every update, including a bare SET updated_at = now() that records activity, except one that changes lead_interest / lead_interest_at and nothing else, which records what the lead said rather than activity on the item, and one made while a login is being deleted.';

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
        'buyer_users', 'calendar_feed_tokens',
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

ALTER FUNCTION public.hand_over_workspace_rows() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.hand_over_workspace_rows()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER hand_over_workspace_rows
  BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.hand_over_workspace_rows();

-- ------------------------------------------------------------
-- Records that never change accept losing a deleted author.
--
-- SECURITY DEFINER so that "the author is gone" cannot be answered by
-- what the caller is allowed to see.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.deal_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.actor_id IS NOT NULL AND NEW.actor_id IS NULL
       AND to_jsonb(NEW) - 'actor_id' = to_jsonb(OLD) - 'actor_id'
       AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.actor_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'deal_events are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- A cascade from the parent deal is the one delete that may pass:
  -- by the time it reaches this row the deal is already gone.
  IF EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id) THEN
    RAISE EXCEPTION 'deal_events are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.deal_updates_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.published_by IS NOT NULL AND NEW.published_by IS NULL
       AND to_jsonb(NEW) - 'published_by' = to_jsonb(OLD) - 'published_by'
       AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.published_by) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'deal_updates are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id) THEN
    RAISE EXCEPTION 'deal_updates are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_invoice_immutability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- The profile that raised it is gone: ON DELETE SET NULL, nothing else.
  IF OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
     AND to_jsonb(NEW) - 'created_by' = to_jsonb(OLD) - 'created_by'
     AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = OLD.created_by) THEN
    RETURN NEW;
  END IF;

  -- A draft is still being written; nothing is frozen yet.
  IF OLD.status = 'draft' THEN
    IF NEW.status NOT IN ('draft', 'issued', 'cancelled') THEN
      RAISE EXCEPTION
        'A draft invoice can only be issued or cancelled, not marked %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Past draft, the number is spent and the customer may hold a copy.
  IF NEW.status = 'draft' THEN
    RAISE EXCEPTION 'An issued invoice cannot return to draft'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'A cancelled invoice cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'paid' AND NEW.status NOT IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'A paid invoice can only be cancelled'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Everything the printed document asserts. Not frozen, and therefore
  -- absent here: status and its timestamps, cancel_reason, pdf_path,
  -- and the signature trio (signature, signed_at, document_hash), which
  -- a DSC or eSign provider fills in after issue.
  IF (
    NEW.account_id,     NEW.deal_id,          NEW.property_id,
    NEW.contact_id,     NEW.party_id,         NEW.invoice_number,
    NEW.financial_year, NEW.sequence_number,  NEW.invoice_date,
    NEW.side,           NEW.share_percent,    NEW.issuer,
    NEW.bill_to,        NEW.line_items,       NEW.place_of_supply,
    NEW.place_of_supply_code,                 NEW.gst_mode,
    NEW.gst_rate,       NEW.taxable_total,    NEW.cgst,
    NEW.sgst,           NEW.igst,             NEW.grand_total,
    NEW.amount_in_words, NEW.currency,        NEW.notes,
    NEW.created_by,     NEW.created_at,       NEW.issued_at
  ) IS DISTINCT FROM (
    OLD.account_id,     OLD.deal_id,          OLD.property_id,
    OLD.contact_id,     OLD.party_id,         OLD.invoice_number,
    OLD.financial_year, OLD.sequence_number,  OLD.invoice_date,
    OLD.side,           OLD.share_percent,    OLD.issuer,
    OLD.bill_to,        OLD.line_items,       OLD.place_of_supply,
    OLD.place_of_supply_code,                 OLD.gst_mode,
    OLD.gst_rate,       OLD.taxable_total,    OLD.cgst,
    OLD.sgst,           OLD.igst,             OLD.grand_total,
    OLD.amount_in_words, OLD.currency,        OLD.notes,
    OLD.created_by,     OLD.created_at,       OLD.issued_at
  ) THEN
    RAISE EXCEPTION
      'Invoice % is % and its contents can no longer change. Cancel it and raise a new one.',
      COALESCE(OLD.invoice_number, OLD.id::text), OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_deal_document_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rank_from INTEGER;
  rank_to INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id) THEN
      RETURN OLD;
    END IF;
    IF OLD.superseded_by IS NOT NULL
       OR OLD.status IN ('approved', 'executed') THEN
      RAISE EXCEPTION 'An approved, executed or superseded document is superseded, not deleted'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;

  -- The profile that uploaded it is gone: ON DELETE SET NULL, nothing else.
  IF OLD.uploaded_by IS NOT NULL AND NEW.uploaded_by IS NULL
     AND to_jsonb(NEW) - 'uploaded_by' = to_jsonb(OLD) - 'uploaded_by'
     AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = OLD.uploaded_by) THEN
    RETURN NEW;
  END IF;

  IF OLD.superseded_by IS NOT NULL THEN
    RAISE EXCEPTION 'A superseded document cannot change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    rank_from := CASE OLD.status
      WHEN 'draft' THEN 1 WHEN 'reviewed' THEN 2
      WHEN 'approved' THEN 3 WHEN 'executed' THEN 4 ELSE 0 END;
    rank_to := CASE NEW.status
      WHEN 'draft' THEN 1 WHEN 'reviewed' THEN 2
      WHEN 'approved' THEN 3 WHEN 'executed' THEN 4 ELSE 0 END;
    IF rank_to <= rank_from THEN
      RAISE EXCEPTION 'Document status only moves forward'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  IF NEW.superseded_by IS NOT NULL AND NEW.superseded_by = NEW.id THEN
    RAISE EXCEPTION 'A document cannot supersede itself'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.listing_feedback_stamp_source()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
     AND to_jsonb(NEW) - 'created_by' = to_jsonb(OLD) - 'created_by'
     AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.created_by) THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    NEW.source := 'contact';
    NEW.created_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.deal_events_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deal_updates_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_invoice_immutability() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_deal_document_lifecycle() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.listing_feedback_stamp_source() FROM PUBLIC, anon, authenticated;
