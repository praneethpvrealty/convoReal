CREATE TABLE IF NOT EXISTS pulse_enquiry_archives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  enquiry_id UUID NOT NULL,
  activity_at TIMESTAMPTZ NOT NULL,
  archived_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (account_id, kind, enquiry_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.pulse_enquiry_archives'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at BEFORE UPDATE ON pulse_enquiry_archives
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

ALTER TABLE pulse_enquiry_archives ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pulse_enquiry_archives'
      AND policyname = 'pulse_enquiry_archives_select'
  ) THEN
    CREATE POLICY pulse_enquiry_archives_select ON pulse_enquiry_archives
      FOR SELECT TO authenticated
      USING (account_id IN (SELECT public.member_account_ids()));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pulse_enquiry_rows(p_account_id UUID)
RETURNS TABLE (
  kind TEXT,
  id UUID,
  occurred_at TIMESTAMPTZ,
  activity_at TIMESTAMPTZ,
  contact_id UUID,
  property_id UUID,
  detail JSONB
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN i.inquiry_source IN ('Showcase gate', 'Showcase share')
        THEN 'gate_lead'
      ELSE 'enquiry'
    END::TEXT AS kind,
    i.id,
    COALESCE(i.inquiry_date, i.created_at) AS occurred_at,
    COALESCE(i.inquiry_date, i.created_at) AS activity_at,
    i.contact_id,
    i.property_id,
    jsonb_build_object(
      'source', i.inquiry_source,
      'via_portal_link', i.via_portal_link
    ) AS detail
  FROM public.contact_property_inquiries i
  WHERE i.account_id = p_account_id

  UNION ALL

  SELECT
    'location_request',
    r.id,
    r.created_at,
    r.created_at,
    r.contact_id,
    r.property_id,
    jsonb_build_object(
      'status', r.status,
      'requester_name',
        CASE WHEN r.via_contact_id IS NULL AND r.via_share_id IS NULL
          THEN r.requester_name END,
      'requester_phone',
        CASE WHEN r.via_contact_id IS NULL AND r.via_share_id IS NULL
          THEN r.requester_phone END,
      'identity_protected',
        r.via_contact_id IS NOT NULL OR r.via_share_id IS NOT NULL
    )
  FROM public.property_location_requests r
  WHERE r.account_id = p_account_id
    AND COALESCE(r.scope, 'location') = 'location'

  UNION ALL

  SELECT
    'document_request',
    d.id,
    d.created_at,
    d.created_at,
    NULL::UUID,
    d.property_id,
    jsonb_build_object(
      'status', d.status,
      'requester_name', d.requester_name,
      'requester_phone', d.requester_phone
    )
  FROM public.property_document_requests d
  WHERE d.account_id = p_account_id

  UNION ALL

  SELECT
    'rating',
    pr.id,
    COALESCE(pr.updated_at, pr.created_at),
    COALESCE(pr.updated_at, pr.created_at),
    pr.contact_id,
    pr.property_id,
    jsonb_build_object(
      'rating', pr.rating,
      'miss_reasons', to_jsonb(pr.miss_reasons),
      'session_key', left(pr.session_key, 8)
    )
  FROM public.property_ratings pr
  WHERE pr.account_id = p_account_id

  UNION ALL

  SELECT
    CASE e.event_type WHEN 'shortlist' THEN 'shortlist' ELSE 'whatsapp_tap' END,
    e.id,
    e.created_at,
    e.created_at,
    e.contact_id,
    e.property_id,
    jsonb_build_object(
      'action', e.metadata->>'action',
      'shortlist', e.metadata->'shortlist' = 'true'::jsonb,
      'session_key', left(e.session_key, 8)
    )
  FROM public.showcase_events e
  WHERE e.account_id = p_account_id
    AND e.event_type IN ('shortlist', 'whatsapp_click')
    AND (e.event_type <> 'shortlist' OR e.metadata->>'action' = 'add')

  UNION ALL

  SELECT
    'check_in',
    n.id,
    COALESCE(n.sent_at, n.created_at),
    GREATEST(COALESCE(n.sent_at, n.created_at), n.responded_at),
    n.contact_id,
    n.property_id,
    jsonb_build_object(
      'channel', n.channel,
      'response', n.response,
      'responded_at', n.responded_at,
      'dwell_ms', n.dwell_ms
    )
  FROM public.showcase_view_nudges n
  WHERE n.account_id = p_account_id
    AND n.status = 'sent'
$$;

REVOKE ALL ON FUNCTION public.pulse_enquiry_rows(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pulse_enquiry_feed(
  p_account_id UUID,
  p_before TIMESTAMPTZ DEFAULT NULL,
  p_before_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 40,
  p_kind TEXT DEFAULT NULL,
  p_archived BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  kind TEXT,
  id UUID,
  occurred_at TIMESTAMPTZ,
  contact_id UUID,
  contact_name TEXT,
  contact_phone TEXT,
  property_id UUID,
  property_title TEXT,
  property_code TEXT,
  detail JSONB
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    r.kind,
    r.id,
    r.occurred_at,
    c.id AS contact_id,
    c.name AS contact_name,
    c.phone AS contact_phone,
    r.property_id,
    p.title AS property_title,
    p.property_code,
    r.detail
  FROM pulse_enquiry_rows(p_account_id) r
  LEFT JOIN contacts c
    ON c.id = r.contact_id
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
  LEFT JOIN properties p ON p.id = r.property_id AND p.account_id = p_account_id
  WHERE is_account_member(p_account_id)
    AND (p_kind IS NULL OR r.kind = p_kind)
    AND p_archived = EXISTS (
      SELECT 1 FROM pulse_enquiry_archives a
      WHERE a.account_id = p_account_id
        AND a.kind = r.kind
        AND a.enquiry_id = r.id
        AND a.activity_at >= r.activity_at
    )
    AND (
      p_before IS NULL
      OR (p_before_id IS NULL AND r.occurred_at < p_before)
      OR (r.occurred_at, r.id) < (p_before, p_before_id)
    )
  ORDER BY r.occurred_at DESC, r.id DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$;

CREATE OR REPLACE FUNCTION public.set_pulse_enquiry_archived(
  p_account_id UUID,
  p_kind TEXT,
  p_id UUID,
  p_archived BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF is_account_writer(p_account_id, 'agent') IS NOT TRUE THEN
    RAISE EXCEPTION 'Not allowed to archive enquiries' USING ERRCODE = '42501';
  END IF;
  IF p_archived THEN
    INSERT INTO pulse_enquiry_archives
      (account_id, kind, enquiry_id, activity_at, archived_by)
    SELECT p_account_id, r.kind, r.id, r.activity_at, auth.uid()
    FROM pulse_enquiry_rows(p_account_id) r
    WHERE r.kind = p_kind AND r.id = p_id
    ON CONFLICT (account_id, kind, enquiry_id) DO UPDATE
      SET activity_at = EXCLUDED.activity_at,
          archived_by = EXCLUDED.archived_by;
  ELSE
    DELETE FROM pulse_enquiry_archives a
    WHERE a.account_id = p_account_id
      AND a.kind = p_kind
      AND a.enquiry_id = p_id;
  END IF;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_old_pulse_enquiries(
  p_account_id UUID,
  p_before TIMESTAMPTZ,
  p_kind TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_archived INTEGER;
BEGIN
  IF is_account_writer(p_account_id, 'agent') IS NOT TRUE THEN
    RAISE EXCEPTION 'Not allowed to archive enquiries' USING ERRCODE = '42501';
  END IF;
  INSERT INTO pulse_enquiry_archives AS a
    (account_id, kind, enquiry_id, activity_at, archived_by)
  SELECT p_account_id, r.kind, r.id, r.activity_at, auth.uid()
  FROM pulse_enquiry_rows(p_account_id) r
  WHERE r.activity_at < p_before
    AND (p_kind IS NULL OR r.kind = p_kind)
    AND NOT (
      r.kind IN ('location_request', 'document_request')
      AND COALESCE(r.detail->>'status', '') = 'pending'
    )
  ON CONFLICT (account_id, kind, enquiry_id) DO UPDATE
    SET activity_at = EXCLUDED.activity_at,
        archived_by = EXCLUDED.archived_by
    WHERE a.activity_at < EXCLUDED.activity_at;
  GET DIAGNOSTICS v_archived = ROW_COUNT;
  RETURN v_archived;
END;
$$;

REVOKE ALL ON FUNCTION public.pulse_enquiry_feed(UUID, TIMESTAMPTZ, UUID, INTEGER, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_pulse_enquiry_archived(UUID, TEXT, UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.archive_old_pulse_enquiries(UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pulse_enquiry_feed(UUID, TIMESTAMPTZ, UUID, INTEGER, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_pulse_enquiry_archived(UUID, TEXT, UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_old_pulse_enquiries(UUID, TIMESTAMPTZ, TEXT) TO authenticated;
