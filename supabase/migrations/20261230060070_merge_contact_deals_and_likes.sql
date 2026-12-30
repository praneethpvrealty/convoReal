-- Hand the remaining deals and the listing likes of a merged-away contact to
-- the contact that is kept. The contacts merge endpoint calls both functions
-- through its service-role client after merge_contact_listing_feedback and
-- merge_contact_journey, and before hiding the source contact.

CREATE OR REPLACE FUNCTION public.merge_contact_deals(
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
  -- leave updated_at alone. A deal whose journey entry stayed with the
  -- duplicate stays with that entry.
  PERFORM set_config('app.deleting_login', 'on', true);
  UPDATE deals d
  SET contact_id = p_target_contact_id
  WHERE d.account_id = p_account_id
    AND d.contact_id = p_source_contact_id
    AND NOT EXISTS (
      SELECT 1 FROM journey_items ji
      WHERE ji.id = d.source_journey_item_id
        AND ji.contact_id = p_source_contact_id
    );
  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_contact_property_likes(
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
  v_source_key TEXT := 'wa:' || p_source_contact_id::text;
  v_target_key TEXT := 'wa:' || p_target_contact_id::text;
BEGIN
  IF p_source_contact_id = p_target_contact_id OR (
    SELECT COUNT(*) FROM contacts
    WHERE account_id = p_account_id
      AND id IN (p_source_contact_id, p_target_contact_id)
  ) <> 2 THEN
    RAISE EXCEPTION 'Both contacts must be different and belong to the account';
  END IF;

  -- A WhatsApp Shortlist tap is keyed by its contact, one per listing. Where
  -- both contacts tapped, the later tap stands and the listing counts one
  -- like, as it does when one contact taps twice.
  DELETE FROM property_likes older
  USING property_likes newer
  WHERE older.account_id = p_account_id
    AND newer.account_id = p_account_id
    AND older.property_id = newer.property_id
    AND (
      (older.session_key = v_source_key AND newer.session_key = v_target_key
        AND older.created_at <= newer.created_at)
      OR (older.session_key = v_target_key AND newer.session_key = v_source_key
        AND older.created_at < newer.created_at)
    );

  -- app.deleting_login is the switch update_updated_at_column() reads to
  -- leave updated_at alone.
  PERFORM set_config('app.deleting_login', 'on', true);
  UPDATE property_likes
  SET contact_id = p_target_contact_id,
      session_key = CASE WHEN session_key = v_source_key
        THEN v_target_key ELSE session_key END
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;
  PERFORM set_config('app.deleting_login', v_before, true);

  -- The kept contact's journey entries carry the yes now on file, and lose
  -- one the client has since taken back.
  UPDATE journey_items ji
  SET lead_interest = y.lead_interest,
      lead_interest_at = y.lead_interest_at
  FROM journey_items own
  CROSS JOIN LATERAL journey_lead_interest_on_file(
    own.account_id, own.contact_id, own.property_id
  ) y
  WHERE ji.id = own.id
    AND own.account_id = p_account_id
    AND own.contact_id = p_target_contact_id
    AND (
      (y.lead_interest IS NOT NULL
        AND y.lead_interest IS DISTINCT FROM own.lead_interest
        AND own.lead_interest IS DISTINCT FROM 'interested')
      OR (own.lead_interest IS NOT NULL AND EXISTS (
        SELECT 1 FROM listing_feedback f
        WHERE f.account_id = own.account_id
          AND f.contact_id = own.contact_id
          AND f.property_id = own.property_id
          AND f.verdict = 'rejected'
          AND f.source = 'contact'
          AND f.updated_at > COALESCE(own.lead_interest_at, '-infinity')
      ))
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.journey_lead_interest_on_file(UUID, UUID, UUID)
  TO service_role;

REVOKE ALL ON FUNCTION public.merge_contact_deals(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_deals(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_deals(UUID, UUID, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION public.merge_contact_property_likes(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_property_likes(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_property_likes(UUID, UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.merge_contact_deals(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s deals to the contact kept by a merge, except one whose journey entry stayed with the duplicate.';
COMMENT ON FUNCTION public.merge_contact_property_likes(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s listing likes to the contact kept by a merge and refreshes the lead interest on that contact''s journey entries.';
