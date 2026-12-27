-- ============================================================
-- copilot_live_text_search
--
-- The Helper's live mode reads any kind of record the member asks
-- about. PostgREST filters cannot search inside array or jsonb columns
-- (a contact's areas, projects and requirement profiles) or across a
-- record's notes and tags, so this function finds the ids of the
-- records of one kind whose text holds every given word, and names
-- the fields that matched.
--
-- SECURITY INVOKER: every table is read under the caller's own RLS
-- policies, so it returns nothing the member could not already list.
--
-- Additive: a new function.
-- ============================================================

CREATE OR REPLACE FUNCTION public.copilot_live_text_search(
  p_account_id UUID,
  p_entity TEXT,
  p_terms TEXT[],
  p_limit INT DEFAULT 40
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
  WITH terms AS (
    SELECT ARRAY(
      SELECT DISTINCT LOWER(BTRIM(t))
      FROM UNNEST(COALESCE(p_terms, '{}'::TEXT[])) AS t
      WHERE LENGTH(BTRIM(t)) >= 2
      LIMIT 8
    ) AS words
  ),
  hay AS (
    SELECT c.id, c.updated_at AS at, f.label, LOWER(COALESCE(f.txt, '')) AS txt
    FROM contacts c
    CROSS JOIN LATERAL (VALUES
      ('name', CONCAT_WS(' ', c.name, c.second_name, c.name_tag, c.company)),
      ('classification', CONCAT_WS(' ', c.classification, c.lead_temp, c.source)),
      ('requirement', CONCAT_WS(' ', c.requirements, c.requirement_profiles::TEXT)),
      ('project', CONCAT_WS(' ',
        ARRAY_TO_STRING(c.projects_of_interest, ' '),
        ARRAY_TO_STRING(c.pref_projects, ' '))),
      ('area', CONCAT_WS(' ',
        ARRAY_TO_STRING(c.areas_of_interest, ' '),
        ARRAY_TO_STRING(c.pref_areas, ' '))),
      ('property type', CONCAT_WS(' ',
        ARRAY_TO_STRING(c.property_interests, ' '),
        ARRAY_TO_STRING(c.pref_property_types, ' '))),
      ('tag', (
        SELECT STRING_AGG(t.name, ' ')
        FROM contact_tags ct
        JOIN tags t ON t.id = ct.tag_id
        WHERE ct.contact_id = c.id)),
      ('note', (
        SELECT STRING_AGG(n.note_text, ' ')
        FROM contact_notes n
        WHERE n.contact_id = c.id))
    ) AS f(label, txt)
    WHERE p_entity = 'contacts'
      AND c.account_id = p_account_id
      AND c.merged_into_id IS NULL
      AND COALESCE(c.is_archived, FALSE) = FALSE
      AND COALESCE(c.is_dead, FALSE) = FALSE
      AND COALESCE(c.chain_only, FALSE) = FALSE

    UNION ALL
    SELECT p.id, p.updated_at, f.label, LOWER(COALESCE(f.txt, ''))
    FROM properties p
    CROSS JOIN LATERAL (VALUES
      ('title', CONCAT_WS(' ', p.title, p.property_code)),
      ('project', p.project),
      ('location', CONCAT_WS(' ', p.location, p.sublocality, p.city)),
      ('type', CONCAT_WS(' ', p.type, p.listing_type, p.status)),
      ('tag', p.tags_text)
    ) AS f(label, txt)
    WHERE p_entity = 'properties' AND p.account_id = p_account_id

    UNION ALL
    SELECT d.id, d.updated_at, f.label, LOWER(COALESCE(f.txt, ''))
    FROM deals d
    CROSS JOIN LATERAL (VALUES
      ('title', d.title),
      ('note', CONCAT_WS(' ', d.notes, d.lost_note)),
      ('contact', (
        SELECT CONCAT_WS(' ', c.name, c.second_name, c.company)
        FROM contacts c WHERE c.id = d.contact_id)),
      ('listing', (
        SELECT CONCAT_WS(' ', p.title, p.property_code, p.project)
        FROM properties p WHERE p.id = d.property_id)),
      ('stage', (
        SELECT s.name FROM pipeline_stages s WHERE s.id = d.stage_id))
    ) AS f(label, txt)
    WHERE p_entity = 'deals' AND d.account_id = p_account_id

    UNION ALL
    SELECT a.id, a.start_time, f.label, LOWER(COALESCE(f.txt, ''))
    FROM appointments a
    CROSS JOIN LATERAL (VALUES
      ('title', CONCAT_WS(' ', a.title, a.event_type)),
      ('detail', CONCAT_WS(' ', a.description, a.location, a.agenda, a.outcome)),
      ('contact', (
        SELECT CONCAT_WS(' ', c.name, c.second_name, c.company)
        FROM contacts c WHERE c.id = a.contact_id)),
      ('listing', (
        SELECT CONCAT_WS(' ', p.title, p.property_code, p.project)
        FROM properties p WHERE p.id = a.property_id))
    ) AS f(label, txt)
    WHERE p_entity = 'events'
      AND a.account_id = p_account_id
      AND a.archived_at IS NULL

    UNION ALL
    SELECT t.id, COALESCE(t.due_date, t.updated_at), f.label, LOWER(COALESCE(f.txt, ''))
    FROM todos t
    CROSS JOIN LATERAL (VALUES
      ('title', t.title),
      ('detail', t.description),
      ('contact', (
        SELECT CONCAT_WS(' ', c.name, c.second_name, c.company)
        FROM contacts c WHERE c.id = t.contact_id)),
      ('listing', (
        SELECT CONCAT_WS(' ', p.title, p.property_code, p.project)
        FROM properties p WHERE p.id = t.property_id))
    ) AS f(label, txt)
    WHERE p_entity = 'tasks' AND t.account_id = p_account_id

    UNION ALL
    SELECT v.id, COALESCE(v.last_message_at, v.updated_at), f.label, LOWER(COALESCE(f.txt, ''))
    FROM conversations v
    CROSS JOIN LATERAL (VALUES
      ('contact', (
        SELECT CONCAT_WS(' ', c.name, c.second_name, c.company)
        FROM contacts c WHERE c.id = v.contact_id)),
      ('last message', v.last_message_text)
    ) AS f(label, txt)
    WHERE p_entity = 'conversations' AND v.account_id = p_account_id

    UNION ALL
    SELECT b.id, b.updated_at, f.label, LOWER(COALESCE(f.txt, ''))
    FROM broadcasts b
    CROSS JOIN LATERAL (VALUES
      ('name', b.name),
      ('template', b.template_name),
      ('status', b.status)
    ) AS f(label, txt)
    WHERE p_entity = 'broadcasts' AND b.account_id = p_account_id

    UNION ALL
    SELECT l.id, l.updated_at, f.label, LOWER(COALESCE(f.txt, ''))
    FROM liaisons l
    CROSS JOIN LATERAL (VALUES
      ('name', l.name),
      ('area', l.office_area),
      ('service', l.services::TEXT),
      ('note', l.notes)
    ) AS f(label, txt)
    WHERE p_entity = 'liaisons' AND l.account_id = p_account_id

    UNION ALL
    SELECT m.id, m.updated_at, f.label, LOWER(COALESCE(f.txt, ''))
    FROM automations m
    CROSS JOIN LATERAL (VALUES
      ('name', m.name),
      ('detail', CONCAT_WS(' ', m.description, m.trigger_type))
    ) AS f(label, txt)
    WHERE p_entity = 'automations' AND m.account_id = p_account_id
  ),
  agg AS (
    SELECT
      h.id,
      MAX(h.at) AS at,
      STRING_AGG(h.txt, ' ') AS everything,
      ARRAY_AGG(DISTINCT h.label) FILTER (
        WHERE EXISTS (
          SELECT 1 FROM UNNEST((SELECT words FROM terms)) AS w
          WHERE POSITION(w IN h.txt) > 0)
      ) AS matched
    FROM hay h
    GROUP BY h.id
  ),
  hit AS (
    SELECT a.id, a.at, a.matched
    FROM agg a
    WHERE CARDINALITY((SELECT words FROM terms)) > 0
      AND NOT EXISTS (
        SELECT 1 FROM UNNEST((SELECT words FROM terms)) AS w
        WHERE POSITION(w IN a.everything) = 0)
  )
  SELECT h.id, COALESCE(h.matched, '{}'::TEXT[]), COUNT(*) OVER ()::BIGINT
  FROM hit h
  ORDER BY h.at DESC NULLS LAST, h.id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100);
$$;

COMMENT ON FUNCTION public.copilot_live_text_search(UUID, TEXT, TEXT[], INT) IS
  'Helper live mode: ids of the records of one kind (contacts, properties, deals, events, tasks, conversations, broadcasts, liaisons, automations) whose text holds every given word, with the fields that matched. SECURITY INVOKER, so the caller''s RLS policies decide what is read.';

REVOKE ALL ON FUNCTION public.copilot_live_text_search(UUID, TEXT, TEXT[], INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copilot_live_text_search(UUID, TEXT, TEXT[], INT) TO authenticated;
