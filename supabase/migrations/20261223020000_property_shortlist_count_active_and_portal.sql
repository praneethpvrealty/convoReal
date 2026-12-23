-- ============================================================
-- 20261223020000_property_shortlist_count_active_and_portal.sql
-- Two corrections to property_shortlist_count
-- (20261223013000_owner_listing_report.sql):
--   - a journey counts only while it is active and not waiting hidden in
--     the Captured tray, and not on a retired stage (position 1000+,
--     20260919120000_journey_stages_mirror_pipeline.sql);
--   - a portal buyer the agency has no contact for is counted, once. A
--     buyer linked to a contact is counted as that contact.
-- Replaces a live function, so it is applied after the change merges.
-- ============================================================

CREATE OR REPLACE FUNCTION public.property_shortlist_count(
  p_account_id UUID,
  p_property_id UUID
)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH portal AS (
    SELECT
      b.buyer_user_id,
      COALESCE(b.contact_id, l.contact_id) AS contact_id
    FROM buyer_shortlist_items b
    LEFT JOIN LATERAL (
      SELECT x.contact_id
      FROM buyer_contact_links x
      WHERE x.buyer_user_id = b.buyer_user_id
        AND x.account_id = p_account_id
        AND x.status = 'active'
      ORDER BY x.created_at
      LIMIT 1
    ) l ON TRUE
    WHERE b.account_id = p_account_id
      AND b.property_id = p_property_id
      AND b.source <> 'shared'
  ),
  picked AS (
    SELECT e.contact_id
    FROM showcase_events e
    WHERE e.account_id = p_account_id
      AND e.property_id = p_property_id
      AND e.event_type = 'shortlist'
    UNION
    SELECT l.contact_id
    FROM property_likes l
    WHERE l.account_id = p_account_id
      AND l.property_id = p_property_id
    UNION
    SELECT portal.contact_id
    FROM portal
    UNION
    SELECT j.contact_id
    FROM journey_items j
    JOIN journey_stages s ON s.id = j.stage_id
    WHERE j.account_id = p_account_id
      AND j.property_id = p_property_id
      AND j.status = 'active'
      AND NOT j.hidden
      AND s.stage_kind <> 'lost'
      AND s.position < 1000
      AND s.position > (
        SELECT MIN(f.position)
        FROM journey_stages f
        WHERE f.account_id = p_account_id
      )
  )
  SELECT CASE WHEN is_account_member(p_account_id) THEN (
    (
      SELECT COUNT(*)
      FROM picked k
      JOIN contacts c
        ON c.id = k.contact_id
       AND c.account_id = p_account_id
      JOIN properties p
        ON p.id = p_property_id
       AND p.account_id = p_account_id
      WHERE NOT COALESCE(c.is_merged, FALSE)
        AND c.id IS DISTINCT FROM p.owner_contact_id
    ) + (
      SELECT COUNT(DISTINCT portal.buyer_user_id)
      FROM portal
      WHERE portal.contact_id IS NULL
    )
  )::INTEGER ELSE 0 END;
$$;

REVOKE ALL ON FUNCTION public.property_shortlist_count(UUID, UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_shortlist_count(UUID, UUID)
  TO authenticated;
