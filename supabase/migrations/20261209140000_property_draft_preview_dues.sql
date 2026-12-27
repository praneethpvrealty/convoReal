CREATE TABLE IF NOT EXISTS property_draft_preview_dues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_id UUID NOT NULL UNIQUE REFERENCES property_draft_sessions(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  header TEXT NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL,
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_property_draft_preview_dues_heartbeat
  ON property_draft_preview_dues (heartbeat_at);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.property_draft_preview_dues'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at BEFORE UPDATE ON property_draft_preview_dues
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

ALTER TABLE property_draft_preview_dues ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'property_draft_preview_dues'
      AND policyname = 'property_draft_preview_dues_select'
  ) THEN
    CREATE POLICY property_draft_preview_dues_select ON property_draft_preview_dues
      FOR SELECT USING (is_account_member(account_id));
  END IF;
END $$;
