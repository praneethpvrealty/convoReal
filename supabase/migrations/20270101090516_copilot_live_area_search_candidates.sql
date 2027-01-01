-- ============================================================
-- copilot_live_area_search, second form
--
-- The first form decided by itself which rows are inside a part of
-- the city, by looking for each locality's name as a whole word. The
-- matching engine reads a locality more loosely ("Indira Nagar" is
-- Indiranagar, "Electronics City Phase 1" is Electronic City), so the
-- two disagreed about the same listing.
--
-- This form only narrows. Each place is given as "phrase|stems|longer".
-- A locality comes as the engine's own stems ("|indira|",
-- "|electronic|") and a row is kept when every stem starts
-- a word of its locality text. A road ("brigade road||") and the part
-- itself ("northeast bengaluru||") come as a phrase that must stand
-- there as whole words: "Brigade" alone is a builder. A phrase is not
-- counted inside a longer name given with it ("airport road||old
-- airport road"). Nothing is a bare substring: "rt" (RT Nagar) must not
-- pass every "apartment", nor "hal" (HAL) every "-halli", or false rows
-- would fill the list before it is cut.
--
-- The locality text is put the way the app puts it (liveAreaText in
-- src/lib/copilot/live/records.ts): "rd" is "road", "main road" is
-- "road", "m g road" is "mg road", "north east" is "northeast", so East
-- Bengaluru is not read into "South-East Bengaluru". Each text is put
-- that way on its own, so nothing is joined across two of them. The
-- row's locality text comes back in `matched`, and the app confirms
-- each row by whole stems.
--
-- A contact's locality text is the areas they want: their own areas
-- and the areas of each active requirement. An area they ruled out
-- is not among them.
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
    SELECT DISTINCT n.phrase, n.stems, n.longer
    FROM UNNEST(COALESCE(p_places, '{}'::TEXT[])) AS p
    CROSS JOIN LATERAL (
      SELECT
        BTRIM(REGEXP_REPLACE(
          LOWER(SPLIT_PART(p, '|', 1)), '[^a-z0-9]+', ' ', 'g')) AS phrase,
        ARRAY(
          SELECT s
          FROM REGEXP_SPLIT_TO_TABLE(LOWER(SPLIT_PART(p, '|', 2)), '[^a-z0-9]+') AS s
          WHERE s <> ''
        ) AS stems,
        ARRAY_TO_STRING(ARRAY(
          SELECT l.name
          FROM UNNEST(STRING_TO_ARRAY(LOWER(SPLIT_PART(p, '|', 3)), ';')) AS raw
          CROSS JOIN LATERAL (
            SELECT BTRIM(REGEXP_REPLACE(raw, '[^a-z0-9]+', ' ', 'g')) AS name
          ) AS l
          WHERE l.name <> ''
        ), '|') AS longer
    ) AS n
    WHERE LENGTH(n.phrase) >= 2 OR CARDINALITY(n.stems) > 0
    LIMIT 200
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
        || COALESCE((
          SELECT ARRAY_AGG(area.name)
          FROM JSONB_ARRAY_ELEMENTS(
            CASE WHEN JSONB_TYPEOF(c.requirement_profiles) = 'array'
              THEN c.requirement_profiles ELSE '[]'::JSONB END
          ) AS profile(body)
          CROSS JOIN LATERAL JSONB_ARRAY_ELEMENTS_TEXT(
            CASE WHEN JSONB_TYPEOF(profile.body -> 'areas') = 'array'
              THEN profile.body -> 'areas' ELSE '[]'::JSONB END
          ) AS area(name)
          WHERE COALESCE(profile.body ->> 'active', 'true') <> 'false'
        ), '{}'::TEXT[]) AS texts,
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
      SELECT COALESCE(STRING_AGG(
        REGEXP_REPLACE(REGEXP_REPLACE(REGEXP_REPLACE(REGEXP_REPLACE(
          ' ' || BTRIM(REGEXP_REPLACE(LOWER(t), '[^a-z0-9]+', ' ', 'g')) || ' ',
          '\mrd\M', 'road', 'g'),
          ' main road ', ' road ', 'g'),
          '\m([a-z]) (?=[a-z]\M)', '\1', 'g'),
          '\m(north|south) (east|west)\M', '\1\2', 'g'), '|'), '') AS area
      FROM UNNEST(h.texts) AS t
    ) AS a
    WHERE EXISTS (
        SELECT 1 FROM places n
        WHERE (LENGTH(n.phrase) >= 2
            AND POSITION(' ' || n.phrase || ' ' IN CASE
              WHEN n.longer = '' THEN a.area
              ELSE REGEXP_REPLACE(a.area, ' (' || n.longer || ') ', ' | ', 'g')
            END) > 0)
          OR (CARDINALITY(n.stems) > 0 AND NOT EXISTS (
            SELECT 1 FROM UNNEST(n.stems) AS stem
            WHERE POSITION(' ' || stem IN a.area) = 0)))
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
  'Helper live mode: the contacts or listings whose locality text holds any given place, as a whole phrase or as every stem at the start of a word, and that hold every other given word, with that locality text in matched for the app to confirm. Places are given as phrase|stems|longer names. SECURITY INVOKER, so the caller''s RLS policies decide what is read.';

REVOKE ALL ON FUNCTION public.copilot_live_area_search(UUID, TEXT, TEXT[], TEXT[], INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copilot_live_area_search(UUID, TEXT, TEXT[], TEXT[], INT) TO authenticated;
