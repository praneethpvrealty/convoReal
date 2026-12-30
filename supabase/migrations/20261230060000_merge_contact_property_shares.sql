-- Hand the share ledger of a merged-away contact to the contact that is kept.
-- The contacts merge endpoint calls this through its service-role client after
-- verifying account membership and before hiding the source contact.

CREATE OR REPLACE FUNCTION public.merge_contact_property_shares(
  p_account_id UUID,
  p_source_contact_id UUID,
  p_target_contact_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_source_contact_id = p_target_contact_id OR (
    SELECT COUNT(*) FROM contacts
    WHERE account_id = p_account_id
      AND id IN (p_source_contact_id, p_target_contact_id)
  ) <> 2 THEN
    RAISE EXCEPTION 'Both contacts must be different and belong to the account';
  END IF;

  -- Where both were sent the listing, the kept contact's row takes the later
  -- send. The other row stays behind as history, so a reply to its feedback
  -- prompt still finds the listing.
  UPDATE property_shares kept
  SET last_shared_at = COALESCE(dup.last_shared_at, dup.created_at)
  FROM property_shares dup
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND kept.account_id = p_account_id
    AND kept.contact_id = p_target_contact_id
    AND kept.property_id = dup.property_id
    AND COALESCE(dup.last_shared_at, dup.created_at)
      > COALESCE(kept.last_shared_at, kept.created_at);

  UPDATE property_shares dup
  SET contact_id = p_target_contact_id
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND NOT EXISTS (
      SELECT 1 FROM property_shares kept
      WHERE kept.account_id = p_account_id
        AND kept.contact_id = p_target_contact_id
        AND kept.property_id = dup.property_id
    );

  -- One person is asked for feedback on a listing once.
  UPDATE property_shares
  SET feedback_status = 'skipped', feedback_sent_at = NULL
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id
    AND feedback_status = 'pending';
END;
$$;

REVOKE ALL ON FUNCTION public.merge_contact_property_shares(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_property_shares(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_property_shares(UUID, UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.merge_contact_property_shares(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s listing shares to the contact kept by a merge.';
