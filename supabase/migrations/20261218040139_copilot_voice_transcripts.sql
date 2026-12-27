-- ============================================================
-- copilot_voice_transcripts — what the Helper heard, so the quality
-- of spoken instructions can be checked by language.
--
-- One row per recording sent to POST /api/copilot/transcribe: the
-- words as spoken in the original language and script, the English
-- the Helper acted on, the language, the transcriber's own clarity
-- verdict, and whether the clients were told to send it at once.
-- A clear transcript in English, Hindi, Kannada, Telugu or Tamil is
-- sent straight away; anything else stays in the composer for review.
--
-- Written only by service-role code (src/lib/copilot/voice-log.ts)
-- with account_id and user_id taken from the authenticated caller.
-- A member can read only their own recordings' transcripts.
--
-- Purely additive and idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.copilot_voice_transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  platform TEXT NOT NULL DEFAULT 'web'
    CHECK (platform IN ('web', 'mobile')),
  language TEXT NOT NULL
    CHECK (language IN ('en', 'hi', 'kn', 'te', 'ta', 'other')),
  clarity TEXT NOT NULL
    CHECK (clarity IN ('clear', 'unsure', 'unclear')),
  auto_send BOOLEAN NOT NULL DEFAULT FALSE,
  heard TEXT NOT NULL DEFAULT '',
  english TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_copilot_voice_transcripts_account_created
  ON public.copilot_voice_transcripts (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_copilot_voice_transcripts_quality
  ON public.copilot_voice_transcripts (language, clarity, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_copilot_voice_transcripts_user
  ON public.copilot_voice_transcripts (user_id)
  WHERE user_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.copilot_voice_transcripts'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at
      BEFORE UPDATE ON public.copilot_voice_transcripts
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END;
$$;

ALTER TABLE public.copilot_voice_transcripts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'copilot_voice_transcripts'
      AND policyname = 'copilot_voice_transcripts_select_own'
  ) THEN
    CREATE POLICY copilot_voice_transcripts_select_own
      ON public.copilot_voice_transcripts
      FOR SELECT
      TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND public.is_account_member(account_id)
      );
  END IF;
END;
$$;

REVOKE ALL ON TABLE public.copilot_voice_transcripts
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.copilot_voice_transcripts TO authenticated;

COMMENT ON TABLE public.copilot_voice_transcripts IS
  'Helper voice input: what was heard, the English acted on, language and clarity, for checking transcript quality.';
