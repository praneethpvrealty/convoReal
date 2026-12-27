-- 20261212104650_contacts_interest_counts.sql
-- How many contacts each option of the Contacts "Enquired for" picker
-- would list, for a bounded set of listings and project names, by the
-- rules the filter itself applies: first-choice interest (the contact's
-- last enquired listing or a Manual enquiry row) per listing, and per
-- project the same across its units plus contacts who named the
-- project. Counts unarchived contacts of contacts_listable only.
-- SECURITY INVOKER, so RLS applies as it does to a direct read.

CREATE FUNCTION public.contacts_interest_counts(
  p_account_id UUID,
  p_property_ids UUID[],
  p_projects TEXT[]
)
RETURNS TABLE (
  kind TEXT,
  value TEXT,
  contacts BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH live AS (
    SELECT c.id, c.last_inquired_property_id,
           c.projects_of_interest, c.pref_projects
    FROM contacts_listable(p_account_id) c
    WHERE c.is_archived = false
  ),
  wanted AS (
    SELECT 'property'::text AS kind, p.id::text AS value, p.id AS property_id
    FROM properties p
    WHERE p.account_id = p_account_id
      AND p.id = ANY (p_property_ids)
    UNION ALL
    SELECT 'project'::text, pj.name, p.id
    FROM unnest(p_projects) AS pj(name)
    JOIN properties p
      ON p.account_id = p_account_id
     AND p.project = pj.name
  ),
  hits AS (
    SELECT w.kind, w.value, l.id
    FROM wanted w
    JOIN live l ON l.last_inquired_property_id = w.property_id
    UNION
    SELECT w.kind, w.value, l.id
    FROM wanted w
    JOIN contact_property_inquiries i
      ON i.property_id = w.property_id
     AND i.inquiry_source = 'Manual'
    JOIN live l ON l.id = i.contact_id
    UNION
    SELECT 'project'::text, pj.name, l.id
    FROM unnest(p_projects) AS pj(name)
    JOIN live l
      ON l.projects_of_interest @> ARRAY[pj.name]
      OR l.pref_projects @> ARRAY[pj.name]
  )
  SELECT h.kind, h.value, count(*)
  FROM hits h
  WHERE is_account_member(p_account_id)
    AND cardinality(p_property_ids) <= 100
    AND cardinality(p_projects) <= 100
  GROUP BY h.kind, h.value;
$$;

COMMENT ON FUNCTION public.contacts_interest_counts(UUID, UUID[], TEXT[]) IS
  'Unarchived listable contacts per Enquired-for option (at most 100 listings and 100 project names of one account), by the rules of the Contacts interest filter. An option with no contacts returns no row.';

REVOKE ALL ON FUNCTION public.contacts_interest_counts(UUID, UUID[], TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.contacts_interest_counts(UUID, UUID[], TEXT[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.contacts_interest_counts(UUID, UUID[], TEXT[]) TO authenticated;
