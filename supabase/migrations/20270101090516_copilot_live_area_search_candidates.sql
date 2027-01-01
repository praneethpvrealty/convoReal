-- ============================================================
-- copilot_live_area_search, second form
--
-- The first form decided by itself which rows are inside a part of
-- the city, by looking for each locality's name as a whole word. The
-- matching engine reads a locality more loosely ("Indira Nagar" is
-- Indiranagar, "Electronics City Phase 1" is Electronic City), so the
-- two disagreed about the same listing.
--
-- This form only narrows. Each place is given as the engine's own
-- stems ("indira", "electronic"), and a row is kept when every stem
-- of one place appears in its locality text. That is always at least
-- what the engine accepts. The row's locality text comes back in
-- `matched`, and the app confirms each row with the engine's rule
-- (src/lib/copilot/live/records.ts), so there is one rule.
--
-- The other words asked for are now looked for in the same fields as
-- copilot_live_text_search, which the first form left some of out
-- (a listing's location, a contact's areas and notes).
--
-- SECURITY INVOKER: every table is read under the caller's own RLS
-- policies, so it returns nothing the member could not already list.
--
-- Replaces an existing function: applied only after the change that
-- reads `matched` this way is merged.
-- ============================================================

CREATE OR REPLACE FUNCTION public.copilot_live_area_search(
  p_account_id UUID,
  p_entity TEXT,
  p_places TEXT[],
  p_terms TEXT[] DEFAULT '{}'::TEXT[],
  p_limit INT DEFAULT 100
)
RETURNS TABLE (
  id UUID,
  matched TEXT[],
  total BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH places AS (
    SELECT ARRAY(
      SELECT DISTINCT n.name
      FROM UNNEST(COALESCE(p_places, '{}'::TEXT[])) AS p
      CROSS JOIN LATERAL (
        SELECT BTRIM(REGEXP_REPLACE(LOWER(p), '[^a-z0-9]+', ' ', 'g')) AS name
      ) AS n
      WHERE LENGTH(n.name) >= 2
      LIMIT 200
    ) AS names
  ),
  terms AS (
    SELECT ARRAY(
      SELECT DISTINCT LOWER(BTRIM(t))
      FROM UNNEST(COALESCE(p_terms, '{}'::TEXT[])) AS t
      WHERE LENGTH(BTRIM(t)) >= 2
      LIMIT 8
    ) AS words
  ),
  hay AS (
    SELECT
      c.id,
      c.updated_at AS at,
      COALESCE(c.areas_of_interest, '{}'::TEXT[])
        || COALESCE(c.pref_areas, '{}'::TEXT[])
        || ARRAY[
          COALESCE(c.requirements, ''),
          LEFT(COALESCE(c.requirement_profiles::TEXT, ''), 4000)
        ] AS texts,
      CONCAT_WS(' ',
        c.name, c.second_name, c.name_tag, c.company,
        c.classification, c.lead_temp, c.source,
        c.requirements, c.requirement_profiles::TEXT,
        ARRAY_TO_STRING(c.projects_of_interest, ' '),
        ARRAY_TO_STRING(c.pref_projects, ' '),
        ARRAY_TO_STRING(c.areas_of_interest, ' '),
        ARRAY_TO_STRING(c.pref_areas, ' '),
        ARRAY_TO_STRING(c.property_interests, ' '),
        ARRAY_TO_STRING(c.pref_property_types, ' '),
        (SELECT STRING_AGG(t.name, ' ')
         FROM contact_tags ct
         JOIN tags t ON t.id = ct.tag_id
         WHERE ct.contact_id = c.id),
        (SELECT STRING_AGG(n.note_text, ' ')
         FROM contact_notes n
         WHERE n.contact_id = c.id)) AS everything
    FROM contacts c
    WHERE p_entity = 'contacts'
      AND c.account_id = p_account_id
      AND c.merged_into_id IS NULL
      AND COALESCE(c.is_archived, FALSE) = FALSE
      AND COALESCE(c.is_dead, FALSE) = FALSE
      AND COALESCE(c.chain_only, FALSE) = FALSE

    UNION ALL
    SELECT
      p.id,
      p.updated_at,
      ARRAY[
        COALESCE(p.locality_canonical, ''),
        COALESCE(p.sublocality, ''),
        COALESCE(p.location, ''),
        COALESCE(p.project, ''),
        COALESCE(p.title, '')
      ],
      CONCAT_WS(' ',
        p.title, p.property_code, p.project,
        p.location, p.sublocality, p.locality_canonical, p.city,
        p.type, p.listing_type, p.status, p.tags_text)
    FROM properties p
    WHERE p_entity = 'properties'
      AND p.account_id = p_account_id
      AND LOWER(BTRIM(COALESCE(p.city, ''))) IN ('', 'bengaluru', 'bangalore')
  ),
  hit AS (
    SELECT h.id, h.at, h.texts
    FROM hay h
    CROSS JOIN LATERAL (
      SELECT LOWER(ARRAY_TO_STRING(h.texts, ' | ')) AS area
    ) AS a
    WHERE EXISTS (
        SELECT 1 FROM UNNEST((SELECT names FROM places)) AS n
        WHERE NOT EXISTS (
          SELECT 1 FROM UNNEST(STRING_TO_ARRAY(n, ' ')) AS stem
          WHERE POSITION(stem IN a.area) = 0))
      AND NOT EXISTS (
        SELECT 1 FROM UNNEST((SELECT words FROM terms)) AS w
        WHERE POSITION(w IN LOWER(COALESCE(h.everything, ''))) = 0)
  )
  SELECT h.id, h.texts, COUNT(*) OVER ()::BIGINT
  FROM hit h
  ORDER BY h.at DESC NULLS LAST, h.id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 300);
$$;

COMMENT ON FUNCTION public.copilot_live_area_search(UUID, TEXT, TEXT[], TEXT[], INT) IS
  'Helper live mode: the contacts or listings whose locality text holds every stem of any given place and that hold every other given word, with that locality text in matched for the app to confirm by the matching engine''s rule. SECURITY INVOKER, so the caller''s RLS policies decide what is read.';

REVOKE ALL ON FUNCTION public.copilot_live_area_search(UUID, TEXT, TEXT[], TEXT[], INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copilot_live_area_search(UUID, TEXT, TEXT[], TEXT[], INT) TO authenticated;
