CREATE TABLE IF NOT EXISTS project_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'business'
    CHECK (channel IN ('business', 'personal')),
  share_count INTEGER NOT NULL DEFAULT 1,
  last_shared_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (account_id, project_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_project_shares_project
  ON project_shares (account_id, project_id, last_shared_at DESC);

ALTER TABLE project_shares ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'project_shares'
      AND policyname = 'project_shares_select'
  ) THEN
    CREATE POLICY project_shares_select ON project_shares FOR SELECT
      USING (is_account_member(account_id));
  END IF;
  ALTER POLICY project_shares_select ON project_shares
    USING (
      is_account_member(account_id)
      AND EXISTS (
        SELECT 1 FROM contacts c WHERE c.id = project_shares.contact_id
      )
    );
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'project_shares'
      AND policyname = 'project_shares_insert'
  ) THEN
    CREATE POLICY project_shares_insert ON project_shares FOR INSERT
      WITH CHECK (is_account_writer(account_id, 'agent'));
  END IF;
  ALTER POLICY project_shares_insert ON project_shares
    WITH CHECK (
      is_account_writer(account_id, 'agent')
      AND EXISTS (
        SELECT 1 FROM projects pr
        WHERE pr.id = project_shares.project_id
          AND pr.account_id = project_shares.account_id
      )
      AND EXISTS (
        SELECT 1 FROM contacts c
        WHERE c.id = project_shares.contact_id
          AND c.account_id = project_shares.account_id
      )
    );
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'project_shares'
      AND policyname = 'project_shares_update'
  ) THEN
    CREATE POLICY project_shares_update ON project_shares FOR UPDATE
      USING (is_account_writer(account_id, 'agent'))
      WITH CHECK (is_account_writer(account_id, 'agent'));
  END IF;
  ALTER POLICY project_shares_update ON project_shares
    WITH CHECK (
      is_account_writer(account_id, 'agent')
      AND EXISTS (
        SELECT 1 FROM projects pr
        WHERE pr.id = project_shares.project_id
          AND pr.account_id = project_shares.account_id
      )
      AND EXISTS (
        SELECT 1 FROM contacts c
        WHERE c.id = project_shares.contact_id
          AND c.account_id = project_shares.account_id
      )
    );
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'project_shares'
      AND policyname = 'project_shares_delete'
  ) THEN
    CREATE POLICY project_shares_delete ON project_shares FOR DELETE
      USING (is_account_writer(account_id, 'agent'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.project_shares'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at BEFORE UPDATE ON project_shares
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.record_project_share(
  p_account_id UUID,
  p_project_id UUID,
  p_contact_id UUID,
  p_channel TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  INSERT INTO project_shares (
    account_id, project_id, contact_id, channel, created_by
  )
  SELECT p_account_id, p_project_id, p_contact_id, p_channel, auth.uid()
  WHERE EXISTS (
      SELECT 1 FROM projects pr
      WHERE pr.id = p_project_id AND pr.account_id = p_account_id
    )
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = p_contact_id AND c.account_id = p_account_id
    )
  ON CONFLICT (account_id, project_id, contact_id) DO UPDATE
    SET channel = EXCLUDED.channel,
        share_count = project_shares.share_count + 1,
        last_shared_at = NOW();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'project share not recorded'
      USING ERRCODE = 'no_data_found';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.project_share_status(
  p_account_id UUID,
  p_project_id UUID
)
RETURNS TABLE (
  contact_id UUID,
  name TEXT,
  phone TEXT,
  channel TEXT,
  share_count INTEGER,
  first_shared_at TIMESTAMPTZ,
  last_shared_at TIMESTAMPTZ,
  opens BIGINT,
  listing_views BIGINT,
  last_opened_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.name,
    c.phone,
    s.channel,
    s.share_count,
    s.created_at,
    s.last_shared_at,
    count(e.id) FILTER (WHERE e.event_type = 'open'),
    count(e.id) FILTER (WHERE e.event_type = 'view_property'),
    max(e.created_at)
  FROM project_shares s
  JOIN contacts c
    ON c.id = s.contact_id
   AND c.account_id = p_account_id
   AND (
     EXISTS (
       SELECT 1 FROM profiles profile
       WHERE profile.user_id = (SELECT auth.uid())
         AND profile.account_id = c.account_id
         AND profile.org_role IN ('org_manager', 'org_coordinator')
     )
     OR c.assigned_agent_id = (SELECT auth.uid())
     OR (
       c.assigned_team_id IS NOT NULL
       AND c.assigned_team_id = (
         SELECT profile.team_id FROM profiles profile
         WHERE profile.user_id = (SELECT auth.uid())
           AND profile.account_id = c.account_id
       )
     )
     OR (
       c.assigned_agent_id IS NULL
       AND c.assigned_team_id IS NULL
       AND EXISTS (
         SELECT 1 FROM profiles profile
         WHERE profile.user_id = (SELECT auth.uid())
           AND profile.account_id = c.account_id
           AND profile.org_role IN ('org_manager', 'org_leader')
       )
     )
   )
  LEFT JOIN showcase_events e
    ON e.account_id = p_account_id
   AND e.contact_id = s.contact_id
   AND e.created_at >= s.created_at
   AND (
     (e.event_type = 'open'
       AND e.metadata ->> 'project_id' = p_project_id::text)
     OR (e.event_type = 'view_property'
       AND EXISTS (
         SELECT 1 FROM properties p
         WHERE p.id = e.property_id
           AND p.account_id = p_account_id
           AND p.project_id = p_project_id
       ))
   )
  WHERE s.account_id = p_account_id
    AND s.project_id = p_project_id
    AND is_account_member(p_account_id)
  GROUP BY c.id, c.name, c.phone, s.channel, s.share_count, s.created_at,
    s.last_shared_at
  ORDER BY s.last_shared_at DESC
  LIMIT 200;
$$;

CREATE OR REPLACE FUNCTION public.project_share_totals(
  p_account_id UUID,
  p_project_id UUID
)
RETURNS TABLE (
  shared BIGINT,
  opened BIGINT,
  listing_views BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    count(*),
    count(*) FILTER (WHERE t.opens + t.listing_views > 0),
    COALESCE(sum(t.listing_views), 0)::BIGINT
  FROM (
    SELECT
      count(e.id) FILTER (WHERE e.event_type = 'open') AS opens,
      count(e.id) FILTER (WHERE e.event_type = 'view_property')
        AS listing_views
  FROM project_shares s
  JOIN contacts c
    ON c.id = s.contact_id
   AND c.account_id = p_account_id
   AND (
     EXISTS (
       SELECT 1 FROM profiles profile
       WHERE profile.user_id = (SELECT auth.uid())
         AND profile.account_id = c.account_id
         AND profile.org_role IN ('org_manager', 'org_coordinator')
     )
     OR c.assigned_agent_id = (SELECT auth.uid())
     OR (
       c.assigned_team_id IS NOT NULL
       AND c.assigned_team_id = (
         SELECT profile.team_id FROM profiles profile
         WHERE profile.user_id = (SELECT auth.uid())
           AND profile.account_id = c.account_id
       )
     )
     OR (
       c.assigned_agent_id IS NULL
       AND c.assigned_team_id IS NULL
       AND EXISTS (
         SELECT 1 FROM profiles profile
         WHERE profile.user_id = (SELECT auth.uid())
           AND profile.account_id = c.account_id
           AND profile.org_role IN ('org_manager', 'org_leader')
       )
     )
   )
  LEFT JOIN showcase_events e
    ON e.account_id = p_account_id
   AND e.contact_id = s.contact_id
   AND e.created_at >= s.created_at
   AND (
     (e.event_type = 'open'
       AND e.metadata ->> 'project_id' = p_project_id::text)
     OR (e.event_type = 'view_property'
       AND EXISTS (
         SELECT 1 FROM properties p
         WHERE p.id = e.property_id
           AND p.account_id = p_account_id
           AND p.project_id = p_project_id
       ))
   )
  WHERE s.account_id = p_account_id
    AND s.project_id = p_project_id
    AND is_account_member(p_account_id)
  GROUP BY s.id
  ) t;
$$;


REVOKE ALL ON FUNCTION public.record_project_share(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.project_share_status(UUID, UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_project_share(UUID, UUID, UUID, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.project_share_status(UUID, UUID)
  TO authenticated;
REVOKE ALL ON FUNCTION public.project_share_totals(UUID, UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_share_totals(UUID, UUID)
  TO authenticated;
