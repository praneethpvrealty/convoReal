-- Shares, listing answers, journey entries, deals, likes, ratings, page
-- views, referrals and buyer portal links of contacts merged before the merge moved them. A portal link
-- opens the kept contact's brief to whoever signs in with the duplicate's
-- number, so an old merge of two different numbers leaves its links alone.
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
    SELECT ch.account_id, ch.alias_id, w.id AS winner_id,
           length(regexp_replace(coalesce(a.phone, ''), '\D', '', 'g')) >= 7
             AND right(regexp_replace(a.phone, '\D', '', 'g'), 10)
               = right(regexp_replace(coalesce(w.phone, ''), '\D', '', 'g'), 10)
             AS same_number
    FROM chain ch
    JOIN contacts w
      ON w.id = ch.next_id
     AND w.account_id = ch.account_id
     AND NOT w.is_merged
    JOIN contacts a ON a.id = ch.alias_id
    ORDER BY ch.depth DESC
  LOOP
    PERFORM merge_contact_property_shares(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_listing_feedback(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_journey(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_deals(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_property_likes(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_property_ratings(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_showcase_views(r.account_id, r.alias_id, r.winner_id);
    PERFORM merge_contact_referrals(r.account_id, r.alias_id, r.winner_id);
    IF r.same_number THEN
      PERFORM merge_contact_buyer_links(r.account_id, r.alias_id, r.winner_id);
    END IF;
  END LOOP;
END $$;
