-- Buyer activity for a property owner in Portfolio: how many buyers the
-- agency reached for a listing and how far each one got, without any
-- message content.
--
--   1. accounts.owner_activity_report lets an agency switch the report
--      off for every owner it manages. On by default.
--   2. den_property_buyer_activity returns one row per buyer contact for
--      one listing, built from shares, showcase engagement, enquiries,
--      likes, journey items and appointments. It never reads messages
--      or conversations. Names, phones and drop reasons leave it raw and
--      are masked or categorised by src/lib/den/activity-view.ts before
--      any response; only the service role may execute it.
--
-- Additive only: one new column with a default and one new function.

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS owner_activity_report BOOLEAN NOT NULL DEFAULT TRUE;

CREATE OR REPLACE FUNCTION public.den_property_buyer_activity(
  p_account_id UUID,
  p_property_id UUID
)
RETURNS TABLE (
  contact_name TEXT,
  contact_phone TEXT,
  shared_at TIMESTAMPTZ,
  views INTEGER,
  view_seconds INTEGER,
  gallery_opens INTEGER,
  shortlisted BOOLEAN,
  enquired BOOLEAN,
  interested BOOLEAN,
  journey_status TEXT,
  drop_reason TEXT,
  visits_done INTEGER,
  next_visit_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ,
  total_buyers INTEGER
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH prop AS (
    SELECT p.id, p.owner_contact_id
    FROM properties p
    WHERE p.id = p_property_id AND p.account_id = p_account_id
  ),
  touch AS (
    SELECT s.contact_id, COALESCE(s.last_shared_at, s.created_at) AS at
    FROM property_shares s JOIN prop ON s.property_id = prop.id
    WHERE s.account_id = p_account_id
      AND s.recipient_kind = 'buyer'
      AND s.contact_id IS NOT NULL
    UNION ALL
    SELECT j.contact_id, j.created_at
    FROM journey_items j JOIN prop ON j.property_id = prop.id
    WHERE j.account_id = p_account_id
    UNION ALL
    SELECT i.contact_id, COALESCE(i.inquiry_date, i.created_at)
    FROM contact_property_inquiries i JOIN prop ON i.property_id = prop.id
    WHERE i.account_id = p_account_id AND i.contact_id IS NOT NULL
    UNION ALL
    SELECT e.contact_id, e.created_at
    FROM showcase_events e JOIN prop ON e.property_id = prop.id
    WHERE e.account_id = p_account_id AND e.contact_id IS NOT NULL
    UNION ALL
    SELECT l.contact_id, l.created_at
    FROM property_likes l JOIN prop ON l.property_id = prop.id
    WHERE l.account_id = p_account_id AND l.contact_id IS NOT NULL
    UNION ALL
    SELECT u.contact_id, a.start_time
    FROM appointments a
    JOIN prop ON a.property_id = prop.id
    CROSS JOIN LATERAL unnest(
      array_append(COALESCE(a.contact_ids, '{}'::uuid[]), a.contact_id)
    ) AS u(contact_id)
    WHERE a.account_id = p_account_id
      AND a.archived_at IS NULL
      AND u.contact_id IS NOT NULL
  ),
  buyers AS (
    SELECT t.contact_id, MIN(t.at) AS first_at, MAX(t.at) AS last_at
    FROM touch t
    JOIN prop ON TRUE
    JOIN contacts c
      ON c.id = t.contact_id AND c.account_id = p_account_id
    WHERE t.contact_id IS DISTINCT FROM prop.owner_contact_id
      AND COALESCE(c.classification, '') <> 'Agent'
      AND NOT COALESCE(c.is_merged, FALSE)
    GROUP BY t.contact_id
  )
  SELECT
    c.name,
    c.phone,
    sh.shared_at,
    COALESCE(ev.views, 0)::INTEGER,
    COALESCE(ev.view_seconds, 0)::INTEGER,
    COALESCE(ev.gallery_opens, 0)::INTEGER,
    COALESCE(ev.shortlisted, FALSE) OR lk.liked,
    inq.enquired,
    COALESCE(ji.lead_interest = 'interested', FALSE),
    ji.status,
    ji.drop_reason,
    COALESCE(ap.visits_done, 0)::INTEGER,
    ap.next_visit_at,
    b.first_at,
    GREATEST(b.last_at, ji.updated_at),
    (COUNT(*) OVER ())::INTEGER
  FROM buyers b
  JOIN contacts c ON c.id = b.contact_id
  LEFT JOIN LATERAL (
    SELECT MAX(COALESCE(s.last_shared_at, s.created_at)) AS shared_at
    FROM property_shares s
    WHERE s.account_id = p_account_id
      AND s.property_id = p_property_id
      AND s.contact_id = b.contact_id
      AND s.recipient_kind = 'buyer'
  ) sh ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*) FILTER (WHERE e.event_type = 'view_property') AS views,
      SUM(
        LEAST(
          GREATEST(
            CASE WHEN (e.metadata->>'duration_ms') ~ '^[0-9]+(\.[0-9]+)?$'
              THEN (e.metadata->>'duration_ms')::NUMERIC ELSE 0 END,
            0
          ),
          3600000
        )
      ) FILTER (WHERE e.event_type = 'view_property') / 1000 AS view_seconds,
      COUNT(*) FILTER (WHERE e.event_type = 'gallery') AS gallery_opens,
      BOOL_OR(e.event_type = 'shortlist') AS shortlisted
    FROM showcase_events e
    WHERE e.account_id = p_account_id
      AND e.property_id = p_property_id
      AND e.contact_id = b.contact_id
  ) ev ON TRUE
  LEFT JOIN LATERAL (
    SELECT EXISTS (
      SELECT 1 FROM property_likes l
      WHERE l.account_id = p_account_id
        AND l.property_id = p_property_id
        AND l.contact_id = b.contact_id
    ) AS liked
  ) lk ON TRUE
  LEFT JOIN LATERAL (
    SELECT EXISTS (
      SELECT 1 FROM contact_property_inquiries i
      WHERE i.account_id = p_account_id
        AND i.property_id = p_property_id
        AND i.contact_id = b.contact_id
    ) AS enquired
  ) inq ON TRUE
  LEFT JOIN LATERAL (
    SELECT j.status, j.drop_reason, j.lead_interest, j.updated_at
    FROM journey_items j
    WHERE j.account_id = p_account_id
      AND j.property_id = p_property_id
      AND j.contact_id = b.contact_id
    ORDER BY (j.status = 'active') DESC, j.updated_at DESC
    LIMIT 1
  ) ji ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*) FILTER (
        WHERE a.status = 'completed'
      ) AS visits_done,
      MIN(a.start_time) FILTER (
        WHERE a.status = 'scheduled' AND a.start_time >= NOW()
      ) AS next_visit_at
    FROM appointments a
    WHERE a.account_id = p_account_id
      AND a.property_id = p_property_id
      AND a.archived_at IS NULL
      AND a.event_type IN ('site_visit', 'meeting')
      AND (a.contact_id = b.contact_id OR b.contact_id = ANY(a.contact_ids))
  ) ap ON TRUE
  ORDER BY GREATEST(b.last_at, ji.updated_at) DESC NULLS LAST
  LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.den_property_buyer_activity(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.den_property_buyer_activity(UUID, UUID)
  TO service_role;
