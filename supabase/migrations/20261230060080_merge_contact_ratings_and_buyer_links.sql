-- Hand the star ratings and the buyer portal links of a merged-away contact
-- to the contact that is kept. The contacts merge endpoint calls both
-- functions through its service-role client before hiding the source contact.
--
-- Not additive: find_buyer_contacts() is replaced. It matched merged-away
-- contacts too, so the next portal login would have linked the buyer to the
-- hidden duplicate again, past a link an admin had revoked.

CREATE OR REPLACE FUNCTION public.find_buyer_contacts(p_phone_last10 TEXT)
RETURNS TABLE (
  contact_id UUID,
  account_id UUID,
  contact_name TEXT,
  classification TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.account_id, c.name, c.classification
  FROM contacts c
  WHERE p_phone_last10 <> ''
    AND NOT c.is_merged
    AND right(regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g'), 10) = p_phone_last10
    AND (
      c.classification IN ('Buyer', 'Owner & Buyer')
      OR EXISTS (SELECT 1 FROM contact_property_inquiries i WHERE i.contact_id = c.id)
      OR EXISTS (SELECT 1 FROM property_ratings r WHERE r.contact_id = c.id)
    );
$$;

CREATE OR REPLACE FUNCTION public.merge_contact_property_ratings(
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
  -- leave updated_at alone. A rating belongs to the device that gave it, so
  -- two ratings of one listing both stand, as for one contact on two devices.
  PERFORM set_config('app.deleting_login', 'on', true);
  UPDATE property_ratings
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;
  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_contact_buyer_links(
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

  -- One login linked to both contacts keeps one link, and a link an admin
  -- revoked on either stays revoked.
  UPDATE buyer_contact_links kept
  SET status = 'revoked'
  FROM buyer_contact_links dup
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND dup.status = 'revoked'
    AND kept.account_id = p_account_id
    AND kept.contact_id = p_target_contact_id
    AND kept.buyer_user_id = dup.buyer_user_id
    AND kept.status <> 'revoked';

  DELETE FROM buyer_contact_links dup
  USING buyer_contact_links kept
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND kept.account_id = p_account_id
    AND kept.contact_id = p_target_contact_id
    AND kept.buyer_user_id = dup.buyer_user_id;

  UPDATE buyer_contact_links
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;

  -- app.deleting_login is the switch update_updated_at_column() reads to
  -- leave updated_at alone.
  PERFORM set_config('app.deleting_login', 'on', true);
  UPDATE buyer_shortlist_items
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;

  -- The portal finds the owner listings matched to a buyer by contact id
  -- inside these events.
  UPDATE match_events e
  SET matches = (
    SELECT COALESCE(jsonb_agg(
      CASE WHEN m.value ->> 'id' = p_source_contact_id::text
        THEN jsonb_set(m.value, '{id}', to_jsonb(p_target_contact_id::text))
        ELSE m.value END
      ORDER BY m.ordinality
    ), '[]'::jsonb)
    FROM jsonb_array_elements(e.matches) WITH ORDINALITY m
    WHERE m.value ->> 'id' IS DISTINCT FROM p_source_contact_id::text
      OR NOT e.matches @> jsonb_build_array(
        jsonb_build_object('id', p_target_contact_id::text)
      )
  )
  WHERE e.account_id = p_account_id
    AND e.source = 'deal_mode'
    AND e.matches @> jsonb_build_array(
      jsonb_build_object('id', p_source_contact_id::text)
    );
  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

REVOKE ALL ON FUNCTION public.merge_contact_property_ratings(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_property_ratings(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_property_ratings(UUID, UUID, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION public.merge_contact_buyer_links(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_buyer_links(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_buyer_links(UUID, UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.merge_contact_property_ratings(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s star ratings to the contact kept by a merge.';
COMMENT ON FUNCTION public.merge_contact_buyer_links(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s buyer portal links, shortlist and matched owner listings to the contact kept by a merge.';
