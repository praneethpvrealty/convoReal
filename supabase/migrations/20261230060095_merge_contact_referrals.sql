-- Hand the referrals of a merged-away contact to the contact that is kept:
-- the listings they re-shared, the location requests and enquiries that wait
-- on their consent, and the contacts they referred. The contacts merge
-- endpoint calls it through its service-role client before hiding the source
-- contact. No status, deadline, decision or reveal link changes.

CREATE OR REPLACE FUNCTION public.merge_contact_referrals(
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

  -- One listing keeps one re-share row. A row naming who shared it on wins
  -- over one that names nobody, so no intermediary's consent is dropped;
  -- after that the first recorded wins, as in recordReshareLink().
  DELETE FROM property_reshare_links loser
  USING property_reshare_links winner
  WHERE loser.account_id = p_account_id
    AND winner.account_id = p_account_id
    AND loser.property_id = winner.property_id
    AND loser.contact_id IN (p_source_contact_id, p_target_contact_id)
    AND winner.contact_id IN (p_source_contact_id, p_target_contact_id)
    AND loser.contact_id <> winner.contact_id
    AND (
      COALESCE(winner.parent_contact_id NOT IN (p_source_contact_id, p_target_contact_id), false),
      loser.created_at,
      loser.id
    ) > (
      COALESCE(loser.parent_contact_id NOT IN (p_source_contact_id, p_target_contact_id), false),
      winner.created_at,
      winner.id
    );
  UPDATE property_reshare_links
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;
  UPDATE property_reshare_links
  SET parent_contact_id = NULLIF(p_target_contact_id, contact_id)
  WHERE account_id = p_account_id
    AND (
      parent_contact_id = p_source_contact_id
      OR (contact_id = p_target_contact_id AND parent_contact_id = p_target_contact_id)
    );

  UPDATE property_location_requests
  SET via_contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND via_contact_id = p_source_contact_id;
  UPDATE property_location_requests
  SET pending_consent_contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND pending_consent_contact_id = p_source_contact_id;
  UPDATE property_location_requests r
  SET consent_chain = (
    SELECT jsonb_agg(
      CASE WHEN h.value ->> 'contact_id' = p_source_contact_id::text
        THEN jsonb_set(h.value, '{contact_id}', to_jsonb(p_target_contact_id::text))
        ELSE h.value END
      ORDER BY h.ordinality
    )
    FROM jsonb_array_elements(r.consent_chain) WITH ORDINALITY h
  )
  WHERE r.account_id = p_account_id
    AND r.consent_chain @> jsonb_build_array(
      jsonb_build_object('contact_id', p_source_contact_id::text)
    );

  UPDATE referred_enquiries
  SET via_contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND via_contact_id = p_source_contact_id;

  UPDATE contacts
  SET referrer_contact_id = NULLIF(p_target_contact_id, id)
  WHERE account_id = p_account_id
    AND referrer_contact_id = p_source_contact_id;

  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

REVOKE ALL ON FUNCTION public.merge_contact_referrals(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_referrals(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_referrals(UUID, UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.merge_contact_referrals(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s re-shares, consent asks and referrals to the contact kept by a merge.';
