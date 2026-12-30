-- Shares, listing answers, journey entries, deals and likes of contacts merged
-- before the merge moved them.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    WITH RECURSIVE chain AS (
      SELECT c.account_id, c.id AS alias_id, c.merged_into_id AS next_id,
             1 AS depth
      FROM contacts c
      WHERE c.is_merged AND c.merged_into_id IS NOT NULL
      UNION ALL
      SELECT ch.account_id, ch.alias_id, w.merged_into_id, ch.depth + 1
      FROM chain ch
      JOIN contacts w ON w.id = ch.next_id AND w.account_id = ch.account_id
      WHERE w.is_merged AND w.merged_into_id IS NOT NULL AND ch.depth < 5
    )
    SELECT ch.account_id, ch.alias_id, w.id AS winner_id
    FROM chain ch
    JOIN contacts w
      ON w.id = ch.next_id
     AND w.account_id = ch.account_id
     AND NOT w.is_merged
    ORDER BY ch.depth DESC
  LOOP
    PERFORM merge_contact_property_shares(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_listing_feedback(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_journey(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_deals(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_property_likes(r.account_id, r.alias_id, r.winner_id);
  END LOOP;
END $$;
