-- The unit each contact on one page of the Contacts list matched under
-- an "Enquired for" project filter. The mobile list used to read the
-- page's Manual enquiry rows in the client under a 200-row cap, so a
-- page with more rows than that could lose a label. One row a
-- contact: its newest Manual enquiry into a unit of the project, else
-- its last enquired listing when that is a unit of the project. A
-- contact who only named the project matched no unit and gets no row.
-- SECURITY INVOKER with no SET clause, so RLS applies as it does to a
-- direct read.

CREATE FUNCTION public.contacts_project_unit_matches(
  p_account_id UUID,
  p_project TEXT,
  p_contact_ids UUID[]
)
RETURNS TABLE (contact_id UUID, property_id UUID)
LANGUAGE sql
STABLE
AS $$
  SELECT DISTINCT ON (c.id) c.id, m.property_id
  FROM public.contacts c
  CROSS JOIN LATERAL (
    SELECT i.property_id, 0 AS rank, i.created_at
    FROM public.contact_property_inquiries i
    JOIN public.properties p ON p.id = i.property_id
    WHERE i.contact_id = c.id
      AND i.inquiry_source = 'Manual'
      AND p.account_id = p_account_id
      AND p.project = p_project
    UNION ALL
    SELECT p.id, 1 AS rank, NULL::TIMESTAMPTZ
    FROM public.properties p
    WHERE p.id = c.last_inquired_property_id
      AND p.account_id = p_account_id
      AND p.project = p_project
  ) m
  WHERE c.account_id = p_account_id
    AND c.id = ANY (p_contact_ids)
  ORDER BY c.id, m.rank, m.created_at DESC NULLS LAST, m.property_id;
$$;

COMMENT ON FUNCTION public.contacts_project_unit_matches(UUID, TEXT, UUID[]) IS
  'For the given contacts of one account, the unit of one project each matched under the Contacts Enquired-for filter: newest Manual enquiry first, else the last enquired listing. Labels the rows on screen; the list itself is contacts_listable_interested.';

REVOKE ALL ON FUNCTION public.contacts_project_unit_matches(UUID, TEXT, UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.contacts_project_unit_matches(UUID, TEXT, UUID[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.contacts_project_unit_matches(UUID, TEXT, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contacts_project_unit_matches(UUID, TEXT, UUID[]) TO service_role;
