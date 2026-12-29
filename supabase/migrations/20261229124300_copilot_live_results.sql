-- ============================================================
-- The last results Helper Live showed each member (CPL-051).
--
-- They were held in the app's memory and were gone after a restart.
-- The server keeps five per member and workspace for 30 days. Only the
-- member can read their own; the server writes and deletes them, so
-- there is no write policy.
--
-- A row about a record holds the record's id, not its name, and is
-- filled in from the live record when the result is opened.
--
-- Additive: one new table.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.copilot_live_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_copilot_live_results_member
  ON public.copilot_live_results (user_id, account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_copilot_live_results_account
  ON public.copilot_live_results (account_id);
CREATE INDEX IF NOT EXISTS idx_copilot_live_results_created
  ON public.copilot_live_results (created_at);

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.copilot_live_results
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE public.copilot_live_results ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'copilot_live_results'
      AND policyname = 'copilot_live_results_select_own'
  ) THEN
    CREATE POLICY copilot_live_results_select_own
      ON public.copilot_live_results
      FOR SELECT
      TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND public.is_account_member(account_id)
      );
  END IF;
END;
$$;

REVOKE ALL ON TABLE public.copilot_live_results
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.copilot_live_results TO authenticated;
GRANT ALL ON TABLE public.copilot_live_results TO service_role;
