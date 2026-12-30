-- Hand the journey entries and the property answers (listing_feedback) of a
-- merged-away contact to the contact that is kept. The contacts merge endpoint
-- calls both functions through its service-role client after verifying account
-- membership and before hiding the source contact.
--
-- Not additive: listing_feedback_stamp_source() is replaced. It took every
-- service-role update for the client's own answer, so handing a row to the
-- kept contact would have turned an agent's mark into the client's words.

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
  IF TG_OP = 'UPDATE'
     AND NEW.contact_id IS DISTINCT FROM OLD.contact_id
     AND to_jsonb(NEW) - 'contact_id' = to_jsonb(OLD) - 'contact_id' THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    NEW.source := 'contact';
    NEW.created_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_contact_listing_feedback(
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

  -- One answer stands per listing: the client's own word over an agent's
  -- mark, then the later of the two.
  DELETE FROM listing_feedback kept
  USING listing_feedback dup
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND kept.account_id = p_account_id
    AND kept.contact_id = p_target_contact_id
    AND kept.property_id = dup.property_id
    AND (dup.source = 'contact', dup.updated_at)
      > (kept.source = 'contact', kept.updated_at);

  DELETE FROM listing_feedback dup
  USING listing_feedback kept
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND kept.account_id = p_account_id
    AND kept.contact_id = p_target_contact_id
    AND kept.property_id = dup.property_id;

  -- app.deleting_login is the switch update_updated_at_column() reads to
  -- leave updated_at alone: the answer is as old as it was.
  PERFORM set_config('app.deleting_login', 'on', true);
  UPDATE listing_feedback
  SET contact_id = p_target_contact_id
  WHERE account_id = p_account_id
    AND contact_id = p_source_contact_id;
  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_contact_journey(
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
  r RECORD;
  v_dup_ahead BOOLEAN;
BEGIN
  IF p_source_contact_id = p_target_contact_id OR (
    SELECT COUNT(*) FROM contacts
    WHERE account_id = p_account_id
      AND id IN (p_source_contact_id, p_target_contact_id)
  ) <> 2 THEN
    RAISE EXCEPTION 'Both contacts must be different and belong to the account';
  END IF;

  PERFORM 1 FROM journey_items
  WHERE account_id = p_account_id
    AND contact_id IN (p_source_contact_id, p_target_contact_id)
  ORDER BY id
  FOR UPDATE;

  -- app.deleting_login is the switch the updated_at triggers read to leave
  -- updated_at alone: closing nudges take it as the last activity.
  PERFORM set_config('app.deleting_login', 'on', true);

  -- Both contacts are on the journey for the same listing. Two entries become
  -- one only when that opens, closes or restages no deal; any other pair is
  -- left as it is for an agent to settle.
  FOR r IN
    SELECT dup.id AS dup_id, kept.id AS kept_id,
           dup.status AS dup_status, kept.status AS kept_status,
           dup.hidden AS dup_hidden, kept.hidden AS kept_hidden,
           dup.stage_id AS dup_stage, kept.stage_id AS kept_stage,
           ds.position AS dup_position, ks.position AS kept_position,
           ds.pipeline_stage_id AS dup_pipeline_stage,
           dp.pipeline_id AS dup_pipeline, kp.pipeline_id AS kept_pipeline,
           dd.id AS dup_deal, dd.stage_id AS dup_deal_stage,
           kd.id AS kept_deal
    FROM journey_items dup
    JOIN journey_items kept
      ON kept.account_id = p_account_id
     AND kept.contact_id = p_target_contact_id
     AND kept.property_id = dup.property_id
    JOIN journey_stages ds ON ds.id = dup.stage_id
    JOIN journey_stages ks ON ks.id = kept.stage_id
    LEFT JOIN pipeline_stages dp ON dp.id = ds.pipeline_stage_id
    LEFT JOIN pipeline_stages kp ON kp.id = ks.pipeline_stage_id
    LEFT JOIN deals dd ON dd.source_journey_item_id = dup.id
    LEFT JOIN deals kd ON kd.source_journey_item_id = kept.id
    WHERE dup.account_id = p_account_id
      AND dup.contact_id = p_source_contact_id
  LOOP
    CONTINUE WHEN r.dup_status <> r.kept_status;
    CONTINUE WHEN r.dup_hidden = r.kept_hidden
      AND r.dup_pipeline IS DISTINCT FROM r.kept_pipeline;

    v_dup_ahead := r.dup_status = 'active' AND (
      (r.kept_hidden AND NOT r.dup_hidden)
      OR (r.kept_hidden = r.dup_hidden AND r.dup_position > r.kept_position)
    );

    IF v_dup_ahead THEN
      CONTINUE WHEN r.kept_deal IS NOT NULL;
      CONTINUE WHEN r.dup_deal IS NOT NULL
        AND r.dup_deal_stage IS DISTINCT FROM r.dup_pipeline_stage;
      CONTINUE WHEN r.dup_deal IS NULL
        AND NOT r.dup_hidden AND r.dup_pipeline_stage IS NOT NULL;
      UPDATE deals
      SET source_journey_item_id = r.kept_id,
          contact_id = p_target_contact_id
      WHERE id = r.dup_deal AND account_id = p_account_id;
      UPDATE journey_items kept
      SET stage_id = dup.stage_id,
          hidden = dup.hidden,
          planned_stage_id = dup.planned_stage_id,
          planned_at = dup.planned_at
      FROM journey_items dup
      WHERE kept.id = r.kept_id AND dup.id = r.dup_id;
    ELSE
      CONTINUE WHEN r.dup_deal IS NOT NULL;
    END IF;

    UPDATE journey_items kept
    SET lead_interest = COALESCE(kept.lead_interest, dup.lead_interest),
        lead_interest_at = CASE WHEN kept.lead_interest IS NULL
          THEN dup.lead_interest_at ELSE kept.lead_interest_at END,
        notes = CASE
          WHEN NULLIF(btrim(dup.notes), '') IS NULL
            OR btrim(dup.notes) = btrim(kept.notes) THEN kept.notes
          ELSE concat_ws(E'\n', NULLIF(btrim(kept.notes), ''), btrim(dup.notes))
        END
    FROM journey_items dup
    WHERE kept.id = r.kept_id AND dup.id = r.dup_id;

    UPDATE journey_stage_notes SET item_id = r.kept_id
    WHERE item_id = r.dup_id;
    UPDATE deal_status_notifications SET journey_item_id = r.kept_id
    WHERE journey_item_id = r.dup_id;
    UPDATE closing_deal_nudges SET item_id = r.kept_id
    WHERE item_id = r.dup_id
      AND NOT EXISTS (
        SELECT 1 FROM closing_deal_nudges WHERE item_id = r.kept_id
      );
    UPDATE journey_events e
    SET item_id = r.kept_id,
        dedupe_key = CASE WHEN EXISTS (
          SELECT 1 FROM journey_events k
          WHERE k.item_id = r.kept_id
            AND k.event_type = e.event_type
            AND k.dedupe_key = e.dedupe_key
        ) THEN NULL ELSE e.dedupe_key END
    WHERE e.item_id = r.dup_id;
    DELETE FROM journey_items WHERE id = r.dup_id;
  END LOOP;

  UPDATE deals d
  SET contact_id = p_target_contact_id
  FROM journey_items dup
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND d.account_id = p_account_id
    AND d.source_journey_item_id = dup.id
    AND d.contact_id = p_source_contact_id
    AND NOT EXISTS (
      SELECT 1 FROM journey_items kept
      WHERE kept.account_id = p_account_id
        AND kept.contact_id = p_target_contact_id
        AND kept.property_id = dup.property_id
    );

  UPDATE journey_items dup
  SET contact_id = p_target_contact_id
  WHERE dup.account_id = p_account_id
    AND dup.contact_id = p_source_contact_id
    AND NOT EXISTS (
      SELECT 1 FROM journey_items kept
      WHERE kept.account_id = p_account_id
        AND kept.contact_id = p_target_contact_id
        AND kept.property_id = dup.property_id
    );
  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

REVOKE ALL ON FUNCTION public.merge_contact_listing_feedback(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_listing_feedback(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_listing_feedback(UUID, UUID, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION public.merge_contact_journey(UUID, UUID, UUID)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_contact_journey(UUID, UUID, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contact_journey(UUID, UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.merge_contact_listing_feedback(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s answers on listings to the contact kept by a merge.';
COMMENT ON FUNCTION public.merge_contact_journey(UUID, UUID, UUID) IS
  'Moves a duplicate contact''s journey entries, and the deals they hold, to the contact kept by a merge.';
