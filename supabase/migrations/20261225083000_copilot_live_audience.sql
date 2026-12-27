-- ============================================================
-- 20261225083000_copilot_live_audience.sql
--
-- Helper Live prepared a broadcast to "the buyers of Jade Gardens" from
-- everyone with any trace on that listing. Three of those traces are not
-- interest: a portal lead that an import filed against a dozen listings
-- in the same minute, a journey row that exists only because the member
-- shared the listing, and a person's role, which was never read.
--
-- copilot_property_interest_v5 is v4 (migration 20261222111500) without
-- the bulk portal rows, with shared_only marking a pair known only from
-- our own unanswered share, and with contact names following the
-- contacts_select policy (20261128043424), because the function is
-- SECURITY DEFINER. Its ceiling serves both the Helper's short answers
-- and a broadcast's full audience.
--
-- copilot_live_people says, for contacts already picked, what decides
-- whether a message goes to them: role, a stop or a closed lead, a
-- listing they turned down, and where a project name is really written on
-- their record. SECURITY INVOKER: the caller's own policies apply.
--
-- broadcast_recipients.personal_sent_at records that a member followed up
-- from their own WhatsApp, so neither the Helper nor Retry failed
-- messages that person a second time.
--
-- Additive: two functions and a nullable column.
-- ============================================================

ALTER TABLE public.broadcast_recipients
  ADD COLUMN IF NOT EXISTS personal_sent_at TIMESTAMPTZ;

COMMENT ON COLUMN public.broadcast_recipients.personal_sent_at IS
  'When a member said they sent this person, from their own WhatsApp, what the broadcast could not deliver; NULL when nobody has';

-- A portal lead is always about one listing. Five or more filed for the
-- same person within a minute came from an import, not from them.
CREATE OR REPLACE FUNCTION public.copilot_property_interest_v5(
  p_account_id UUID,
  p_property_ids UUID[] DEFAULT '{}'::UUID[],
  p_contact_ids UUID[] DEFAULT '{}'::UUID[],
  p_since TIMESTAMPTZ DEFAULT NULL,
  p_signal TEXT DEFAULT 'any',
  p_limit INT DEFAULT 6,
  p_roles TEXT[] DEFAULT '{}'::TEXT[]
)
RETURNS TABLE (
  property_id UUID,
  property_title TEXT,
  property_code TEXT,
  contact_id UUID,
  name TEXT,
  second_name TEXT,
  company TEXT,
  classification TEXT,
  enquired BOOLEAN,
  views_count BIGINT,
  shortlisted BOOLEAN,
  visited BOOLEAN,
  liked BOOLEAN,
  interested BOOLEAN,
  journey_stage TEXT,
  journey_status TEXT,
  shared_only BOOLEAN,
  last_at TIMESTAMPTZ,
  conversation_id UUID,
  total BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH scope AS (
    SELECT
      COALESCE(p_property_ids, '{}'::UUID[]) AS property_ids,
      COALESCE(p_contact_ids, '{}'::UUID[]) AS contact_ids,
      COALESCE(NULLIF(LOWER(BTRIM(p_signal)), ''), 'any') AS signal,
      COALESCE(p_roles, '{}'::TEXT[]) AS roles
  ),
  me AS (
    SELECT p.user_id, p.team_id, p.org_role
    FROM profiles p
    WHERE p.user_id = (SELECT auth.uid())
      AND p.account_id = p_account_id
  ),
  enquiries AS (
    SELECT
      cpi.property_id,
      cpi.contact_id,
      COALESCE(cpi.inquiry_date, cpi.created_at) AS at,
      cpi.inquiry_source IN ('Housing', 'Magic Bricks', '99acres')
        AND COUNT(*) FILTER (
          WHERE cpi.inquiry_source IN ('Housing', 'Magic Bricks', '99acres')
        ) OVER (
          PARTITION BY cpi.contact_id
          ORDER BY cpi.created_at
          RANGE BETWEEN INTERVAL '1 minute' PRECEDING
                    AND INTERVAL '1 minute' FOLLOWING
        ) >= 5 AS bulk
    FROM contact_property_inquiries cpi
    WHERE cpi.account_id = p_account_id OR cpi.account_id IS NULL
  ),
  signals AS (
    SELECT
      q.property_id,
      q.contact_id,
      'enquired'::TEXT AS kind,
      NULL::TEXT AS stage,
      NULL::TEXT AS stage_status,
      FALSE AS own_share,
      q.at
    FROM enquiries q
    WHERE q.bulk IS NOT TRUE
    UNION ALL
    SELECT e.property_id, e.contact_id, 'viewed', NULL, NULL, FALSE, e.created_at
    FROM showcase_events e
    WHERE e.account_id = p_account_id
      AND e.event_type = 'view_property'
      AND e.property_id IS NOT NULL
      AND e.contact_id IS NOT NULL
    UNION ALL
    SELECT d.property_id, d.contact_id, 'shortlisted', NULL, NULL, FALSE, d.created_at
    FROM deals d
    WHERE d.account_id = p_account_id
      AND d.property_id IS NOT NULL
    UNION ALL
    SELECT a.property_id, att.contact_id, 'visited', NULL, NULL, FALSE, a.start_time
    FROM appointments a
    CROSS JOIN LATERAL UNNEST(
      CASE WHEN CARDINALITY(COALESCE(a.contact_ids, '{}'::UUID[])) > 0
           THEN a.contact_ids
           ELSE ARRAY[a.contact_id]
      END
    ) AS att(contact_id)
    WHERE a.account_id = p_account_id
      AND a.event_type = 'site_visit'
      AND a.property_id IS NOT NULL
      AND att.contact_id IS NOT NULL
      AND COALESCE(a.status, '') <> 'cancelled'
      AND (a.status = 'completed' OR a.start_time <= NOW())
    UNION ALL
    SELECT
      j.property_id,
      j.contact_id,
      'journey',
      s.name,
      j.status,
      j.source = 'whatsapp_share'
        AND j.lead_interest IS NULL
        AND COALESCE(s.position, 0) = 0,
      COALESCE(j.dropped_at, j.updated_at, j.created_at)
    FROM journey_items j
    LEFT JOIN journey_stages s ON s.id = j.stage_id
    WHERE j.account_id = p_account_id
      AND COALESCE(j.hidden, FALSE) = FALSE
    UNION ALL
    SELECT l.property_id, l.contact_id, 'liked', NULL, NULL, FALSE, l.created_at
    FROM property_likes l
    WHERE l.account_id = p_account_id
      AND l.contact_id IS NOT NULL
    UNION ALL
    SELECT f.property_id, f.contact_id, 'interested', NULL, NULL, FALSE, COALESCE(f.updated_at, f.created_at)
    FROM listing_feedback f
    WHERE f.account_id = p_account_id
      AND f.verdict = 'interested'
  ),
  scoped AS (
    SELECT s.*
    FROM signals s, scope sc
    WHERE (CARDINALITY(sc.property_ids) = 0 OR s.property_id = ANY (sc.property_ids))
      AND (CARDINALITY(sc.contact_ids) = 0 OR s.contact_id = ANY (sc.contact_ids))
      AND (CARDINALITY(sc.property_ids) > 0 OR CARDINALITY(sc.contact_ids) > 0 OR p_since IS NOT NULL)
      AND (p_since IS NULL OR s.at >= p_since)
  ),
  pairs AS (
    SELECT
      s.property_id,
      s.contact_id,
      BOOL_OR(s.kind = 'enquired') AS enquired,
      COUNT(*) FILTER (WHERE s.kind = 'viewed')::BIGINT AS views_count,
      BOOL_OR(s.kind = 'shortlisted') AS shortlisted,
      BOOL_OR(s.kind = 'visited') AS visited,
      BOOL_OR(s.kind = 'liked') AS liked,
      BOOL_OR(s.kind = 'interested') AS interested,
      (ARRAY_AGG(s.stage ORDER BY s.at DESC) FILTER (WHERE s.kind = 'journey'))[1] AS journey_stage,
      (ARRAY_AGG(s.stage_status ORDER BY s.at DESC) FILTER (WHERE s.kind = 'journey'))[1] AS journey_status,
      BOOL_AND(s.own_share) AS shared_only,
      MAX(s.at) AS last_at
    FROM scoped s
    GROUP BY s.property_id, s.contact_id
  ),
  visible AS (
    SELECT
      p.id AS property_id,
      p.title::TEXT AS property_title,
      p.property_code::TEXT AS property_code,
      c.id AS contact_id,
      c.name::TEXT AS name,
      c.second_name::TEXT AS second_name,
      c.company::TEXT AS company,
      c.classification::TEXT AS classification,
      pr.enquired,
      pr.views_count,
      pr.shortlisted,
      pr.visited,
      pr.liked,
      pr.interested,
      pr.journey_stage,
      pr.journey_status,
      pr.shared_only,
      pr.last_at,
      cv.id AS conversation_id
    FROM pairs pr
    JOIN properties p
      ON p.id = pr.property_id
     AND p.account_id = p_account_id
    JOIN contacts c
      ON c.id = pr.contact_id
     AND c.account_id = p_account_id
     AND c.merged_into_id IS NULL
     AND COALESCE(c.chain_only, FALSE) = FALSE
    LEFT JOIN conversations cv
      ON cv.account_id = p_account_id
     AND cv.contact_id = c.id
    CROSS JOIN scope sc
    CROSS JOIN me
    WHERE public.is_account_member(p_account_id)
      AND (
        me.org_role IN ('org_manager', 'org_coordinator')
        OR c.assigned_agent_id = me.user_id
        OR (c.assigned_team_id IS NOT NULL AND c.assigned_team_id = me.team_id)
        OR (
          c.assigned_agent_id IS NULL
          AND c.assigned_team_id IS NULL
          AND me.org_role IN ('org_manager', 'org_leader')
        )
      )
      AND (p.owner_contact_id IS NULL OR p.owner_contact_id <> c.id)
      AND (CARDINALITY(sc.roles) = 0 OR c.classification = ANY (sc.roles))
      AND (
        sc.signal = 'any'
        OR (sc.signal = 'enquired' AND pr.enquired)
        OR (sc.signal = 'viewed' AND pr.views_count > 0)
        OR (sc.signal = 'shortlisted' AND (pr.shortlisted OR pr.journey_stage ILIKE '%shortlist%'))
        OR (sc.signal = 'visited' AND pr.visited)
        OR (sc.signal = 'liked' AND pr.liked)
        OR (sc.signal = 'interested' AND pr.interested)
      )
  ),
  keyed AS (
    SELECT
      v.*,
      CASE WHEN CARDINALITY((SELECT contact_ids FROM scope)) > 0
           THEN v.property_id
           ELSE v.contact_id
      END AS group_key
    FROM visible v
  ),
  collapsed AS (
    SELECT DISTINCT ON (k.group_key) k.*
    FROM keyed k
    ORDER BY k.group_key, k.shared_only, k.last_at DESC NULLS LAST, k.property_id, k.contact_id
  )
  SELECT
    c.property_id,
    c.property_title,
    c.property_code,
    c.contact_id,
    c.name,
    c.second_name,
    c.company,
    c.classification,
    c.enquired,
    c.views_count,
    c.shortlisted,
    c.visited,
    c.liked,
    c.interested,
    c.journey_stage,
    c.journey_status,
    c.shared_only,
    c.last_at,
    c.conversation_id,
    COUNT(*) OVER ()::BIGINT AS total
  FROM collapsed c
  ORDER BY c.last_at DESC NULLS LAST, c.contact_id, c.property_id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 6), 1), 500);
$$;

COMMENT ON FUNCTION public.copilot_property_interest_v5(UUID, UUID[], UUID[], TIMESTAMPTZ, TEXT, INT, TEXT[]) IS
  'Helper: contacts who showed interest in given listings (one row per contact), or listings a given contact showed interest in (one row per listing). Portal leads filed five or more in a minute for one person are an import and do not count; shared_only marks a pair known only from the member''s own unanswered share. Contacts follow the contacts_select policy.';

REVOKE ALL ON FUNCTION public.copilot_property_interest_v5(UUID, UUID[], UUID[], TIMESTAMPTZ, TEXT, INT, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copilot_property_interest_v5(UUID, UUID[], UUID[], TIMESTAMPTZ, TEXT, INT, TEXT[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.copilot_live_people(
  p_account_id UUID,
  p_contact_ids UUID[],
  p_property_ids UUID[] DEFAULT '{}'::UUID[],
  p_phrases TEXT[] DEFAULT '{}'::TEXT[]
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  second_name TEXT,
  name_tag TEXT,
  phone TEXT,
  classification TEXT,
  do_not_contact BOOLEAN,
  said_stop BOOLEAN,
  updates_off BOOLEAN,
  is_dead BOOLEAN,
  is_archived BOOLEAN,
  turned_down BOOLEAN,
  bulk_only BOOLEAN,
  named_in TEXT[]
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH phrases AS (
    SELECT DISTINCT ' ' || x.words AS words
    FROM UNNEST(COALESCE(p_phrases, '{}'::TEXT[])) AS raw
    CROSS JOIN LATERAL (
      SELECT REGEXP_REPLACE(
        BTRIM(REGEXP_REPLACE(LOWER(raw), '[^[:alnum:]]+', ' ', 'g')),
        '(\w{3,})s$', '\1'
      ) AS words
    ) AS x
    WHERE LENGTH(x.words) >= 2
    LIMIT 8
  ),
  picked AS (
    SELECT c.*
    FROM contacts c
    WHERE c.account_id = p_account_id
      AND c.id = ANY (p_contact_ids[1:1000])
      AND c.merged_into_id IS NULL
      AND COALESCE(c.chain_only, FALSE) = FALSE
  ),
  enquiries AS (
    SELECT
      cpi.contact_id,
      cpi.inquiry_source IN ('Housing', 'Magic Bricks', '99acres')
        AND COUNT(*) FILTER (
          WHERE cpi.inquiry_source IN ('Housing', 'Magic Bricks', '99acres')
        ) OVER (
          PARTITION BY cpi.contact_id
          ORDER BY cpi.created_at
          RANGE BETWEEN INTERVAL '1 minute' PRECEDING
                    AND INTERVAL '1 minute' FOLLOWING
        ) >= 5 AS bulk
    FROM contact_property_inquiries cpi
    WHERE cpi.contact_id IN (SELECT k.id FROM picked k)
  )
  SELECT
    c.id,
    c.name::TEXT,
    c.second_name::TEXT,
    c.name_tag::TEXT,
    c.phone::TEXT,
    c.classification::TEXT,
    COALESCE(c.do_not_contact, FALSE),
    c.stop_asked_at IS NOT NULL
      OR (COALESCE(c.is_dead, FALSE) AND COALESCE(c.dead_reason = 'stop_alerts', FALSE)),
    COALESCE(c.buyer_alerts_consent = 'declined', FALSE),
    COALESCE(c.is_dead, FALSE),
    COALESCE(c.is_archived, FALSE),
    EXISTS (
      SELECT 1 FROM listing_feedback f
      WHERE f.account_id = p_account_id
        AND f.contact_id = c.id
        AND f.property_id = ANY (COALESCE(p_property_ids, '{}'::UUID[]))
        AND f.verdict = 'rejected'
    ),
    EXISTS (SELECT 1 FROM enquiries q WHERE q.contact_id = c.id AND q.bulk)
      AND NOT EXISTS (
        SELECT 1 FROM enquiries q WHERE q.contact_id = c.id AND q.bulk IS NOT TRUE)
      AND NOT EXISTS (
        SELECT 1 FROM showcase_events e
        WHERE e.account_id = p_account_id AND e.contact_id = c.id)
      AND NOT EXISTS (
        SELECT 1 FROM listing_feedback f
        WHERE f.account_id = p_account_id
          AND f.contact_id = c.id
          AND f.verdict = 'interested'),
    ARRAY(
      SELECT f.label
      FROM (VALUES
        (1, 'requirement', CONCAT_WS(' | ', c.requirements, c.requirement_profiles::TEXT)),
        (2, 'project', CONCAT_WS(' | ',
          ARRAY_TO_STRING(c.projects_of_interest, ' | '),
          ARRAY_TO_STRING(c.pref_projects, ' | '))),
        (3, 'area', CONCAT_WS(' | ',
          ARRAY_TO_STRING(c.areas_of_interest, ' | '),
          ARRAY_TO_STRING(c.pref_areas, ' | '))),
        (4, 'tag', (
          SELECT STRING_AGG(t.name, ' | ')
          FROM contact_tags ct
          JOIN tags t ON t.id = ct.tag_id
          WHERE ct.contact_id = c.id)),
        (5, 'name', CONCAT_WS(' ', c.name, c.second_name)),
        (6, 'label', CONCAT_WS(' | ', c.name_tag, c.company)),
        (7, 'note', (
          SELECT STRING_AGG(n.note_text, ' | ')
          FROM contact_notes n
          WHERE n.contact_id = c.id))
      ) AS f(rank, label, txt)
      WHERE EXISTS (
        SELECT 1 FROM phrases ph
        WHERE POSITION(
          ph.words IN
          ' ' || REGEXP_REPLACE(LOWER(COALESCE(f.txt, '')), '[^[:alnum:]]+', ' ', 'g')
        ) > 0
      )
      ORDER BY f.rank
    )
  FROM picked c;
$$;

COMMENT ON FUNCTION public.copilot_live_people(UUID, UUID[], UUID[], TEXT[]) IS
  'Helper live mode: for contacts already picked, what decides whether a message goes to them — role, stop or closed lead, a listing they turned down, links that come only from a bulk portal import, and the fields a project name is written in as one phrase. SECURITY INVOKER, so the caller''s RLS policies decide what is read.';

REVOKE ALL ON FUNCTION public.copilot_live_people(UUID, UUID[], UUID[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copilot_live_people(UUID, UUID[], UUID[], TEXT[]) TO authenticated;
