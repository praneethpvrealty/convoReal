-- ============================================================
-- whatsapp_number_profiles: keep what Embedded Signup gave each number
--
-- whatsapp_config holds one live number, so connecting a second number
-- through Embedded Signup overwrote the two-step PIN ConvoReal had set
-- on the first, and connecting the first again registered it with a new
-- PIN, which Meta refuses. Switching the live number to a saved one
-- also left the previous number's business id and token expiry on the
-- live row and lost how the saved number had been connected.
--
-- The saved number now carries the same five columns as
-- whatsapp_config: the switch restores them, and the PIN is read back
-- when the number is connected again.
--
-- Every column is nullable. Existing rows are untouched.
-- ============================================================

ALTER TABLE public.whatsapp_number_profiles
  ADD COLUMN IF NOT EXISTS onboarded_via TEXT,
  ADD COLUMN IF NOT EXISTS business_id TEXT,
  ADD COLUMN IF NOT EXISTS additional_waba_ids TEXT[],
  ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS two_step_pin TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_number_profiles_onboarded_via_check'
      AND conrelid = 'public.whatsapp_number_profiles'::regclass
  ) THEN
    ALTER TABLE public.whatsapp_number_profiles
      ADD CONSTRAINT whatsapp_number_profiles_onboarded_via_check
      CHECK (
        onboarded_via IS NULL
        OR onboarded_via IN ('manual', 'embedded_signup', 'coexistence')
      );
  END IF;
END $$;

COMMENT ON COLUMN public.whatsapp_number_profiles.onboarded_via IS
  'How this number''s credentials arrived, as whatsapp_config.onboarded_via. Restored to the live row when the number is switched back in.';
COMMENT ON COLUMN public.whatsapp_number_profiles.two_step_pin IS
  'AES-256-GCM encrypted (src/lib/whatsapp/encryption.ts) "<phone_number_id>:<pin>". The two-step PIN ConvoReal set when it registered this number during Embedded Signup; read back when the number is connected again.';
