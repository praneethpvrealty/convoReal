-- Page views from a link sent to a contact who has since been merged count
-- for the contact that was kept.
--
-- Not additive: resolve_showcase_visitor() is replaced. It took the contact
-- named by the link or remembered for the device as it stood, so visits kept
-- going to the hidden duplicate. It returns an identity for the activity feed
-- only: it reads and writes no share grant, portal link or other access.

CREATE OR REPLACE FUNCTION public.merged_contact_winner(
  p_account_id UUID,
  p_contact_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_id UUID := p_contact_id;
  v_merged BOOLEAN;
  v_next UUID;
BEGIN
  -- Same rule as mergeWinnerId() in src/lib/contacts/merge-chain.ts.
  FOR hop IN 0..5 LOOP
    SELECT c.is_merged, c.merged_into_id INTO v_merged, v_next
    FROM contacts c
    WHERE c.id = v_id
      AND c.account_id = p_account_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    IF NOT v_merged OR v_next IS NULL THEN
      RETURN v_id;
    END IF;
    v_id := v_next;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_showcase_visitor(
  p_account_id UUID,
  p_session_key TEXT,
  p_contact_id UUID
)
RETURNS TABLE (contact_id UUID, via_contact_id UUID)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_known UUID;
  v_link_contact UUID;
BEGIN
  SELECT COALESCE(merged_contact_winner(p_account_id, d.contact_id), d.contact_id)
    INTO v_known
  FROM showcase_visitor_devices d
  WHERE d.account_id = p_account_id
    AND d.session_key = p_session_key;

  IF p_contact_id IS NOT NULL THEN
    SELECT c.id INTO v_link_contact
    FROM contacts c
    WHERE c.id = merged_contact_winner(p_account_id, p_contact_id)
      AND c.account_id = p_account_id
    FOR UPDATE;
  END IF;

  IF v_known IS NOT NULL THEN
    RETURN QUERY SELECT
      v_known,
      CASE WHEN v_link_contact IS DISTINCT FROM v_known THEN v_link_contact END;
    RETURN;
  END IF;

  IF v_link_contact IS NULL THEN
    RETURN QUERY SELECT NULL::UUID, NULL::UUID;
    RETURN;
  END IF;

  -- A device that claimed the link of any contact merged into this one
  -- counts, or a forwarded viewer would be taken for the contact.
  IF EXISTS (
    WITH RECURSIVE same_person AS (
      SELECT v_link_contact AS id
      UNION
      SELECT c.id
      FROM contacts c
      JOIN same_person s ON c.merged_into_id = s.id
      WHERE c.account_id = p_account_id
        AND c.is_merged
    )
    SELECT 1
    FROM showcase_visitor_devices d
    JOIN same_person s ON s.id = d.contact_id
    WHERE d.account_id = p_account_id
  ) THEN
    RETURN QUERY SELECT NULL::UUID, v_link_contact;
    RETURN;
  END IF;

  INSERT INTO showcase_visitor_devices (account_id, contact_id, session_key)
  VALUES (p_account_id, v_link_contact, p_session_key)
  ON CONFLICT (account_id, session_key) DO NOTHING;

  RETURN QUERY SELECT v_link_contact, NULL::UUID;
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_contact_showcase_views(
  p_account_id UUID,
  p_source_contact_id UUID,
  p_target_contact_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_before TEXT := COALESCE(current_setting('app.deleting_login', true), '');
BEGIN
  IF p_source_contact_id = p_target_contact_id OR (
    SELECT COUNT(*) FROM contacts
    WHERE account_id = p_account_id
      AND id IN (p_source_contact_id, p_target_contact_id)
  ) <> 2 THEN
    RAISE EXCEPTION 'Both contacts must be different and belong to the account';
  END IF;

  -- app.deleting_login is the switch update_updated_at_column() reads to
  -- leave updated_at alone.
  PERFORM set_config('app.deleting_login', 'on', true);

  -- The follow-up history moves first and with the views: without it the
  -- moved views would send the same person a second check-in, or alert the
  -- agent twice. Of two rows for one listing the one that settles it stays.
  DELETE FROM showcase_view_nudges loser
  USING showcase_view_nudges winner
  WHERE loser.account_id = p_account_id
    AND winner.account_id = p_account_id
    AND loser.property_id = winner.property_id
    AND loser.contact_id IN (p_source_contact_id, p_target_contact_id)
    AND winner.contact_id IN (p_source_contact_id, p_target_contact_id)
    AND loser.contact_id <> winner.contact_id
    AND (
      array_position(ARRAY['failed', 'skipped', 'pending', 'sent'], winner.status),
      COALESCE(winner.sent_at, winner.claimed_at),
      winner.id
    ) > (
      array_position(ARRAY['failed', 'skipped', 'pending', 'sent'], loser.status),
      COALESCE(loser.sent_at, loser.claimed_at),
      loser.id
    );
  UPDATE showcase_view_nudges
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;

  DELETE FROM showcase_hot_viewer_alerts loser
  USING showcase_hot_viewer_alerts winner
  WHERE loser.account_id = p_account_id
    AND winner.account_id = p_account_id
    AND loser.property_id = winner.property_id
    AND loser.contact_id IN (p_source_contact_id, p_target_contact_id)
    AND winner.contact_id IN (p_source_contact_id, p_target_contact_id)
    AND loser.contact_id <> winner.contact_id
    AND (winner.alerted_at, winner.id) > (loser.alerted_at, loser.id);
  UPDATE showcase_hot_viewer_alerts
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;

  UPDATE showcase_visitor_devices
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;

  -- Pulse tells whether a share was opened by its recipient by comparing the
  -- two, so the recipient moves with the views.
  UPDATE showcase_share_links
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;

  UPDATE showcase_events
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;
  UPDATE showcase_events
  SET via_contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND via_contact_id = p_source_contact_id;
  -- Nobody is their own guest.
  UPDATE showcase_events
  SET via_contact_id = NULL
  WHERE account_id = p_account_id
    AND contact_id = p_target_contact_id
    AND via_contact_id = p_target_contact_id;

  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

REVOKE ALL ON FUNCTION public.merged_contact_winner(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merged_contact_winner(UUID, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION public.resolve_showcase_visitor(UUID, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_showcase_visitor(UUID, TEXT, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION public.merge_contact_showcase_views(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_showcase_views(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_showcase_views(UUID, UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.merged_contact_winner(UUID, UUID) IS
  'The contact kept after following merges inside one account; NULL when the chain leaves it.';
COMMENT ON FUNCTION public.resolve_showcase_visitor(UUID, TEXT, UUID) IS
  'Pulse beacon identity: known device wins; first device to open a personalized link claims it; later devices are forwarded viewers. A merged contact resolves to the one that was kept.';
COMMENT ON FUNCTION public.merge_contact_showcase_views(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s showcase devices, views, share recipients and view follow-ups to the contact kept by a merge.';
