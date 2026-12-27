-- The Contacts "Enquired for" filter takes several listings and
-- projects at once and lists everyone who enquired about any of them.
-- Same first-choice-interest rules as contacts_listable_interested,
-- which stays for the single-choice clients still installed: a contact
-- matches when its last enquired listing, or a Manual enquiry row, is
-- one of the chosen listings or a unit of one of the chosen projects,
-- or when it named one of the chosen projects. At most 100 listings and
-- 100 projects a call, the bound contacts_interest_counts keeps.
-- SECURITY INVOKER with no SET clause, like contacts_listable, so RLS
-- applies as it does to a direct read.

CREATE FUNCTION public.contacts_listable_interested_any(
  p_account_id UUID,
  p_property_ids UUID[],
  p_projects TEXT[],
  p_tag_id UUID
)
RETURNS SETOF public.contacts
LANGUAGE sql
STABLE
AS $$
  SELECT c.*
  FROM public.contacts_listable(p_account_id) c
  WHERE coalesce(cardinality(p_property_ids), 0) <= 100
    AND coalesce(cardinality(p_projects), 0) <= 100
    AND (
      p_tag_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.contact_tags ct
        WHERE ct.contact_id = c.id
          AND ct.tag_id = p_tag_id
      )
    )
    AND (
      EXISTS (
        SELECT 1
        FROM public.properties p
        WHERE p.account_id = p_account_id
          AND (p.id = ANY (p_property_ids) OR p.project = ANY (p_projects))
          AND (
            c.last_inquired_property_id = p.id
            OR EXISTS (
              SELECT 1
              FROM public.contact_property_inquiries i
              WHERE i.contact_id = c.id
                AND i.property_id = p.id
                AND i.inquiry_source = 'Manual'
            )
          )
      )
      OR c.projects_of_interest && p_projects
      OR c.pref_projects && p_projects
    );
$$;

COMMENT ON FUNCTION public.contacts_listable_interested_any(UUID, UUID[], TEXT[], UUID) IS
  'contacts_listable narrowed to the contacts whose first-choice interest is any of the chosen listings, or any unit of the chosen projects plus those who named one (the multi-select Contacts Enquired-for filter), optionally also carrying one tag. At most 100 of each kind.';

REVOKE ALL ON FUNCTION public.contacts_listable_interested_any(UUID, UUID[], TEXT[], UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.contacts_listable_interested_any(UUID, UUID[], TEXT[], UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.contacts_listable_interested_any(UUID, UUID[], TEXT[], UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contacts_listable_interested_any(UUID, UUID[], TEXT[], UUID) TO service_role;

-- The listing each contact on one page matched among the chosen
-- listings and the units of the chosen projects: its newest Manual
-- enquiry into one of them, else its last enquired listing when that is
-- one of them. A contact who only named a project matched no unit and
-- gets no row.

CREATE FUNCTION public.contacts_interest_unit_matches(
  p_account_id UUID,
  p_property_ids UUID[],
  p_projects TEXT[],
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
      AND (p.id = ANY (p_property_ids) OR p.project = ANY (p_projects))
    UNION ALL
    SELECT p.id, 1 AS rank, NULL::TIMESTAMPTZ
    FROM public.properties p
    WHERE p.id = c.last_inquired_property_id
      AND p.account_id = p_account_id
      AND (p.id = ANY (p_property_ids) OR p.project = ANY (p_projects))
  ) m
  WHERE c.account_id = p_account_id
    AND c.id = ANY (p_contact_ids)
  ORDER BY c.id, m.rank, m.created_at DESC NULLS LAST, m.property_id;
$$;

COMMENT ON FUNCTION public.contacts_interest_unit_matches(UUID, UUID[], TEXT[], UUID[]) IS
  'For the given contacts of one account, the listing each matched under a multi-select Contacts Enquired-for filter, among the chosen listings and the units of the chosen projects: newest Manual enquiry first, else the last enquired listing. Labels the rows on screen; the list itself is contacts_listable_interested_any.';

REVOKE ALL ON FUNCTION public.contacts_interest_unit_matches(UUID, UUID[], TEXT[], UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.contacts_interest_unit_matches(UUID, UUID[], TEXT[], UUID[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.contacts_interest_unit_matches(UUID, UUID[], TEXT[], UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contacts_interest_unit_matches(UUID, UUID[], TEXT[], UUID[]) TO service_role;
