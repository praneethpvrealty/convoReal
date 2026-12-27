-- 20261210061500_contacts_tab_counts_for.sql
-- The Contacts tab counters over a given set of contacts: the pills of a
-- list narrowed by a search or filter, tallied by the same rules as
-- contacts_tab_counts instead of being rebuilt on the device.

CREATE OR REPLACE FUNCTION public.contacts_tab_counts_for(
  p_account_id UUID,
  p_contact_ids UUID[]
)
RETURNS TABLE (
  active BIGINT,
  pending_review BIGINT,
  favorites BIGINT,
  transacted BIGINT,
  market_active BIGINT,
  archived BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH staff AS (
    SELECT DISTINCT right(regexp_replace(pr.phone, '\D', '', 'g'), 8) AS suffix
    FROM profiles pr
    WHERE pr.account_id = p_account_id
      AND length(regexp_replace(pr.phone, '\D', '', 'g')) >= 8
  ),
  live AS (
    SELECT c.id, c.status, c.is_favorite, c.is_archived,
           c.lead_temp, c.last_inquired_property_id
    FROM contacts c
    WHERE c.account_id = p_account_id
      AND c.id = ANY (p_contact_ids)
      AND c.is_merged = false
      AND c.chain_only = false
      AND NOT EXISTS (
        SELECT 1 FROM staff s
        WHERE regexp_replace(c.phone, '\D', '', 'g') LIKE '%' || s.suffix
      )
  )
  SELECT
    count(*) FILTER (WHERE l.status = 'active' AND NOT l.is_archived),
    count(*) FILTER (WHERE l.status = 'pending_review' AND NOT l.is_archived),
    count(*) FILTER (WHERE l.is_favorite AND NOT l.is_archived),
    count(*) FILTER (
      WHERE l.status = 'active' AND NOT l.is_archived
        AND EXISTS (
          SELECT 1 FROM deals d
          WHERE d.account_id = p_account_id
            AND d.contact_id = l.id
            AND d.status = 'won'
        )
    ),
    count(*) FILTER (
      WHERE l.status = 'active' AND NOT l.is_archived
        AND (l.lead_temp = 'HOT' OR l.last_inquired_property_id IS NOT NULL)
    ),
    count(*) FILTER (WHERE l.is_archived)
  FROM live l
  WHERE is_account_member(p_account_id)
    AND cardinality(p_contact_ids) <= 1000;
$$;

COMMENT ON FUNCTION public.contacts_tab_counts_for(UUID, UUID[]) IS
  'Contacts tab counters over at most 1000 given contacts of one account, by the rules of contacts_tab_counts. Used for the pills of a narrowed list.';

REVOKE ALL ON FUNCTION public.contacts_tab_counts_for(UUID, UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.contacts_tab_counts_for(UUID, UUID[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.contacts_tab_counts_for(UUID, UUID[]) TO authenticated;
