-- 20261213123053_contacts_listable_interested.sql
-- The Contacts "Enquired for" filter as a join. The filter used to
-- collect contact ids in the client, at most 150 a lookup, and send
-- them back as an id list, so a popular listing or project listed
-- fewer contacts than it has. Same rules as contacts_interest_counts:
-- first-choice interest (the contact's last enquired listing or a
-- Manual enquiry row) in one listing, or across every unit of a
-- project plus the contacts who named the project. A project, when
-- given, decides alone; the tag is optional. SECURITY INVOKER with no
-- SET clause, like contacts_listable, so RLS applies as it does to a
-- direct read.

CREATE FUNCTION public.contacts_listable_interested(
  p_account_id UUID,
  p_property_id UUID,
  p_project TEXT,
  p_tag_id UUID
)
RETURNS SETOF public.contacts
LANGUAGE sql
STABLE
AS $$
  SELECT c.*
  FROM public.contacts_listable(p_account_id) c
  WHERE (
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
          AND CASE
            WHEN p_project IS NOT NULL THEN p.project = p_project
            ELSE p.id = p_property_id
          END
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
      OR (
        p_project IS NOT NULL
        AND (
          c.projects_of_interest @> ARRAY[p_project]
          OR c.pref_projects @> ARRAY[p_project]
        )
      )
    );
$$;

COMMENT ON FUNCTION public.contacts_listable_interested(UUID, UUID, TEXT, UUID) IS
  'contacts_listable narrowed to the contacts whose first-choice interest is one listing, or any unit of one project plus those who named it (the Contacts Enquired-for filter), optionally also carrying one tag. A join in SQL instead of an id list in the request URL, so the list is not capped.';

REVOKE ALL ON FUNCTION public.contacts_listable_interested(UUID, UUID, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.contacts_listable_interested(UUID, UUID, TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.contacts_listable_interested(UUID, UUID, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contacts_listable_interested(UUID, UUID, TEXT, UUID) TO service_role;
