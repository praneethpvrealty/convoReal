-- ============================================================
-- 20261225040000_showcase_share_link_recipient.sql
--
-- A shared list (?s=, migration 173) kept what was shared but not who it
-- was for, and an unopened share left no trace a member could see: Pulse
-- lists visits, so "has Divya opened it?" had no answer until she did.
-- The share now keeps the contact it was made for, and one function
-- answers, per share, whether it was opened, by whom, and how long each
-- listing was looked at. Additive: a nullable column and a new function.
-- ============================================================

ALTER TABLE showcase_share_links
  ADD COLUMN IF NOT EXISTS contact_id UUID
    CONSTRAINT showcase_share_links_contact_id_fkey
    REFERENCES contacts(id) ON DELETE SET NULL;

COMMENT ON COLUMN showcase_share_links.contact_id IS
  'Who the share was made for; NULL when the sharer named nobody';

CREATE INDEX IF NOT EXISTS idx_showcase_share_links_contact
  ON showcase_share_links (contact_id) WHERE contact_id IS NOT NULL;

-- One row per share, newest first. The recipient's own visits are kept
-- apart from everyone else's, because a personalized link is forwarded as
-- easily as it is opened (migration 20260926130000): opens, time and
-- listings are the recipient's once they have visited, and every
-- visitor's until then, with opened_by_recipient saying which. The public
-- beacon is not trusted to cap a view, so each one counts for at most 30
-- minutes. A share nobody named and nobody opened is left out: the
-- Showcase share screen records one every time it is opened.
CREATE OR REPLACE FUNCTION public.pulse_shared_links(
  p_account_id UUID,
  p_before TIMESTAMPTZ DEFAULT NULL,
  p_before_id UUID DEFAULT NULL,
  p_limit INT DEFAULT 30
)
RETURNS TABLE (
  id UUID,
  created_at TIMESTAMPTZ,
  label TEXT,
  contact_id UUID,
  contact_name TEXT,
  contact_phone TEXT,
  listings_shared INT,
  opened_by_recipient BOOLEAN,
  visitors BIGINT,
  other_visitors BIGINT,
  opens BIGINT,
  dwell_ms BIGINT,
  first_opened_at TIMESTAMPTZ,
  last_opened_at TIMESTAMPTZ,
  known_visitors JSONB,
  listings JSONB
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH shares AS (
    SELECT
      s.id,
      s.created_at,
      s.label,
      COALESCE(cardinality(s.pinned_ids), 0) AS listings_shared,
      c.id AS recipient_id,
      c.name AS recipient_name,
      c.phone AS recipient_phone
    FROM showcase_share_links s
    LEFT JOIN contacts c
      ON c.id = s.contact_id
     AND c.account_id = p_account_id
    WHERE s.account_id = p_account_id
      AND is_account_member(p_account_id)
      AND (
        p_before IS NULL
        OR s.created_at < p_before
        OR (s.created_at = p_before AND s.id < p_before_id)
      )
      AND (
        s.label IS NOT NULL
        OR s.contact_id IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM showcase_events e
          WHERE e.account_id = p_account_id
            AND e.share_id = s.id
        )
      )
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
  ),
  visits AS (
    SELECT
      s.id AS share_id,
      e.session_key,
      e.event_type,
      e.property_id,
      e.contact_id AS visitor_id,
      e.created_at,
      COALESCE(e.contact_id = s.recipient_id, FALSE) AS by_recipient,
      bool_or(COALESCE(e.contact_id = s.recipient_id, FALSE))
        OVER (PARTITION BY s.id) AS recipient_seen,
      CASE
        WHEN e.event_type = 'view_property'
         AND jsonb_typeof(e.metadata->'duration_ms') = 'number'
        THEN LEAST(GREATEST((e.metadata->>'duration_ms')::numeric, 0), 1800000)
        ELSE 0
      END AS view_ms
    FROM shares s
    JOIN showcase_events e
      ON e.account_id = p_account_id
     AND e.share_id = s.id
  ),
  counted AS (
    SELECT v.* FROM visits v WHERE v.by_recipient OR NOT v.recipient_seen
  ),
  everyone AS (
    SELECT
      v.share_id,
      bool_or(v.by_recipient) AS opened_by_recipient,
      count(DISTINCT v.session_key) AS visitors,
      count(DISTINCT v.session_key) FILTER (WHERE NOT v.by_recipient)
        AS other_visitors
    FROM visits v
    GROUP BY v.share_id
  ),
  totals AS (
    SELECT
      v.share_id,
      GREATEST(count(*) FILTER (WHERE v.event_type = 'open'), 1) AS opens,
      round(sum(v.view_ms))::bigint AS dwell_ms,
      min(v.created_at) AS first_opened_at,
      max(v.created_at) AS last_opened_at
    FROM counted v
    GROUP BY v.share_id
  ),
  known AS (
    SELECT
      k.share_id,
      jsonb_agg(
        jsonb_build_object('id', c.id, 'name', c.name)
        ORDER BY c.name, c.id
      ) AS known_visitors
    FROM (
      SELECT DISTINCT v.share_id, v.visitor_id
      FROM visits v
      WHERE v.visitor_id IS NOT NULL
        AND NOT v.by_recipient
    ) k
    JOIN contacts c
      ON c.id = k.visitor_id
     AND c.account_id = p_account_id
    GROUP BY k.share_id
  ),
  looked_at AS (
    SELECT
      v.share_id,
      v.property_id,
      count(*) FILTER (WHERE v.event_type = 'view_property') AS views,
      round(sum(v.view_ms))::bigint AS dwell_ms,
      count(*) FILTER (WHERE v.event_type = 'gallery') AS photo_opens,
      count(*) FILTER (WHERE v.event_type = 'map_click') AS map_taps,
      count(*) FILTER (WHERE v.event_type = 'whatsapp_click') AS whatsapp_taps
    FROM counted v
    WHERE v.property_id IS NOT NULL
    GROUP BY v.share_id, v.property_id
  ),
  listing_rows AS (
    SELECT
      l.share_id,
      jsonb_agg(
        jsonb_build_object(
          'property_id', p.id,
          'title', p.title,
          'property_code', p.property_code,
          'views', l.views,
          'dwell_ms', l.dwell_ms,
          'photo_opens', l.photo_opens,
          'map_taps', l.map_taps,
          'whatsapp_taps', l.whatsapp_taps
        )
        ORDER BY l.dwell_ms DESC, l.views DESC, p.id
      ) AS listings
    FROM looked_at l
    JOIN properties p
      ON p.id = l.property_id
     AND p.account_id = p_account_id
    GROUP BY l.share_id
  )
  SELECT
    s.id,
    s.created_at,
    s.label,
    s.recipient_id,
    s.recipient_name,
    s.recipient_phone,
    s.listings_shared,
    COALESCE(a.opened_by_recipient, FALSE),
    COALESCE(a.visitors, 0),
    COALESCE(a.other_visitors, 0),
    COALESCE(t.opens, 0),
    COALESCE(t.dwell_ms, 0),
    t.first_opened_at,
    t.last_opened_at,
    COALESCE(k.known_visitors, '[]'::jsonb),
    COALESCE(r.listings, '[]'::jsonb)
  FROM shares s
  LEFT JOIN everyone a ON a.share_id = s.id
  LEFT JOIN totals t ON t.share_id = s.id
  LEFT JOIN known k ON k.share_id = s.id
  LEFT JOIN listing_rows r ON r.share_id = s.id
  ORDER BY s.created_at DESC, s.id DESC;
$$;

COMMENT ON FUNCTION public.pulse_shared_links(UUID, TIMESTAMPTZ, UUID, INT) IS
  'Pulse Shared links: each share with its recipient, whether they opened it, time spent and the listings looked at.';

REVOKE ALL ON FUNCTION public.pulse_shared_links(UUID, TIMESTAMPTZ, UUID, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pulse_shared_links(UUID, TIMESTAMPTZ, UUID, INT) TO authenticated;
