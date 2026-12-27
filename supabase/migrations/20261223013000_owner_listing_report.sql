-- ============================================================
-- 20261223013000_owner_listing_report.sql
-- The per-listing report an agent sends the property's owner:
-- enquiries, shortlists and the amounts buyers have quoted.
--
-- property_buyer_quotes holds the latest amount one buyer quoted for
-- one listing. property_bids (migration 135) covers offers placed
-- through Deal Mode and needs a paid unlock, so an amount a buyer names
-- on a call or a chat had nowhere to go.
--
-- property_shortlist_count counts the people who shortlisted a listing:
-- on the showcase (a shortlist or a like), in the buyer portal (their
-- own pick, not one an agency shared), or by moving past the first
-- journey stage.
--
-- Purely additive: a new table and a new function.
-- ============================================================

CREATE TABLE IF NOT EXISTS property_buyer_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, property_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_property_buyer_quotes_property
  ON property_buyer_quotes (property_id);
CREATE INDEX IF NOT EXISTS idx_property_buyer_quotes_contact
  ON property_buyer_quotes (contact_id);

ALTER TABLE property_buyer_quotes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.property_buyer_quotes'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at
      BEFORE UPDATE ON property_buyer_quotes
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'property_buyer_quotes'
      AND policyname = 'property_buyer_quotes_select'
  ) THEN
    CREATE POLICY property_buyer_quotes_select ON property_buyer_quotes
      FOR SELECT
      USING (account_id IN (SELECT public.member_account_ids()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'property_buyer_quotes'
      AND policyname = 'property_buyer_quotes_insert'
  ) THEN
    CREATE POLICY property_buyer_quotes_insert ON property_buyer_quotes
      FOR INSERT
      WITH CHECK (is_account_writer(account_id, 'agent'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'property_buyer_quotes'
      AND policyname = 'property_buyer_quotes_update'
  ) THEN
    CREATE POLICY property_buyer_quotes_update ON property_buyer_quotes
      FOR UPDATE
      USING (is_account_writer(account_id, 'agent'))
      WITH CHECK (is_account_writer(account_id, 'agent'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'property_buyer_quotes'
      AND policyname = 'property_buyer_quotes_delete'
  ) THEN
    CREATE POLICY property_buyer_quotes_delete ON property_buyer_quotes
      FOR DELETE
      USING (is_account_writer(account_id, 'agent'));
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.property_shortlist_count(
  p_account_id UUID,
  p_property_id UUID
)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH picked AS (
    SELECT e.contact_id
    FROM showcase_events e
    WHERE e.account_id = p_account_id
      AND e.property_id = p_property_id
      AND e.event_type = 'shortlist'
    UNION
    SELECT l.contact_id
    FROM property_likes l
    WHERE l.account_id = p_account_id
      AND l.property_id = p_property_id
    UNION
    SELECT b.contact_id
    FROM buyer_shortlist_items b
    WHERE b.account_id = p_account_id
      AND b.property_id = p_property_id
      AND b.source <> 'shared'
    UNION
    SELECT j.contact_id
    FROM journey_items j
    JOIN journey_stages s ON s.id = j.stage_id
    WHERE j.account_id = p_account_id
      AND j.property_id = p_property_id
      AND s.stage_kind <> 'lost'
      AND s.position > (
        SELECT MIN(f.position)
        FROM journey_stages f
        WHERE f.account_id = p_account_id
      )
  )
  SELECT COUNT(*)::INTEGER
  FROM picked k
  JOIN contacts c
    ON c.id = k.contact_id
   AND c.account_id = p_account_id
  JOIN properties p
    ON p.id = p_property_id
   AND p.account_id = p_account_id
  WHERE is_account_member(p_account_id)
    AND NOT COALESCE(c.is_merged, FALSE)
    AND c.id IS DISTINCT FROM p.owner_contact_id;
$$;

REVOKE ALL ON FUNCTION public.property_shortlist_count(UUID, UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_shortlist_count(UUID, UUID)
  TO authenticated;
