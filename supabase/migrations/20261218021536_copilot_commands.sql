-- ============================================================
-- copilot_commands — Helper commands: proposals, outcomes and the
-- monthly usage meter.
--
-- One row per card the Helper proposes from a spoken or typed
-- instruction ("site visit with Ramesh tomorrow 5 pm"). The row id is
-- the proposal id the client confirms, so a confirm is idempotent and
-- the server writes only the fields it stored here, never fields a
-- client sends back.
--
-- The same rows are the meter. One instruction can produce several
-- cards; exactly one of them carries metered = TRUE, so "commands
-- used this month" is a count of metered rows for the account since
-- the first of the month. An instruction that produced no card still
-- cost a model call and is recorded with status 'empty'.
--
-- Written only by service-role code (src/lib/copilot/command-store.ts)
-- with account_id set from the authenticated caller. Members can read
-- their own account's rows; there is no client write policy.
--
-- Purely additive and idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.copilot_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  group_id UUID NOT NULL,
  metered BOOLEAN NOT NULL DEFAULT FALSE,
  command_type TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web'
    CHECK (platform IN ('web', 'mobile')),
  via_voice BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN (
      'proposed', 'confirming', 'confirmed', 'cancelled', 'empty'
    )),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  entity_type TEXT,
  entity_id UUID,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_copilot_commands_account_created
  ON public.copilot_commands (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_copilot_commands_meter
  ON public.copilot_commands (account_id, created_at)
  WHERE metered;

CREATE INDEX IF NOT EXISTS idx_copilot_commands_user
  ON public.copilot_commands (user_id)
  WHERE user_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.copilot_commands'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.copilot_commands
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END;
$$;

ALTER TABLE public.copilot_commands ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'copilot_commands'
      AND policyname = 'copilot_commands_select'
  ) THEN
    CREATE POLICY copilot_commands_select
      ON public.copilot_commands
      FOR SELECT
      TO authenticated
      USING (
        (SELECT auth.uid()) IS NOT NULL
        AND public.is_account_member(account_id)
      );
  END IF;
END;
$$;

REVOKE ALL ON TABLE public.copilot_commands FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.copilot_commands TO authenticated;

COMMENT ON TABLE public.copilot_commands IS
  'Helper commands: one row per proposed card, its outcome, and the monthly usage meter (rows with metered = TRUE).';
