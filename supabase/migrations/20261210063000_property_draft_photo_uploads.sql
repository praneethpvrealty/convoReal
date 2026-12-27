CREATE TABLE IF NOT EXISTS property_draft_photo_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES property_draft_sessions(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_property_draft_photo_uploads_session
  ON property_draft_photo_uploads (session_id, created_at);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.property_draft_photo_uploads'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at BEFORE UPDATE ON property_draft_photo_uploads
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

ALTER TABLE property_draft_photo_uploads ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'property_draft_photo_uploads'
      AND policyname = 'property_draft_photo_uploads_select'
  ) THEN
    CREATE POLICY property_draft_photo_uploads_select ON property_draft_photo_uploads
      FOR SELECT USING (is_account_member(account_id));
  END IF;
END $$;
