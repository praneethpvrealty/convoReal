-- ============================================================
-- whatsapp_config: numbers connected through Meta Embedded Signup
--
-- Embedded Signup hands back a business portfolio id and a business
-- token next to the waba_id / phone_number_id already stored here, and
-- the two-step PIN becomes ours to generate instead of the owner's to
-- type. A number connected this way is still an Official API number, so
-- integration_type stays 'official_api' and every send path, number
-- profile and digest that reads it is unchanged; onboarded_via records
-- how the credentials arrived, which is what support needs when a
-- number stops delivering.
--
-- Every column is nullable. Existing rows are untouched.
-- ============================================================

ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS onboarded_via TEXT,
  ADD COLUMN IF NOT EXISTS business_id TEXT,
  ADD COLUMN IF NOT EXISTS additional_waba_ids TEXT[],
  ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS two_step_pin TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_onboarded_via_check'
      AND conrelid = 'public.whatsapp_config'::regclass
  ) THEN
    ALTER TABLE public.whatsapp_config
      ADD CONSTRAINT whatsapp_config_onboarded_via_check
      CHECK (
        onboarded_via IS NULL
        OR onboarded_via IN ('manual', 'embedded_signup', 'coexistence')
      );
  END IF;
END $$;

COMMENT ON COLUMN public.whatsapp_config.onboarded_via IS
  'How the live credentials arrived: embedded_signup for Meta''s hosted flow, NULL or manual for pasted credentials.';
COMMENT ON COLUMN public.whatsapp_config.business_id IS
  'Meta business portfolio id returned by Embedded Signup.';
COMMENT ON COLUMN public.whatsapp_config.additional_waba_ids IS
  'Other WhatsApp Business Account ids the owner shared in the same Embedded Signup session. One number per account is live; these are kept so they are not lost.';
COMMENT ON COLUMN public.whatsapp_config.token_expires_at IS
  'Expiry of the business token when Meta returned one. NULL means the token does not expire.';
COMMENT ON COLUMN public.whatsapp_config.two_step_pin IS
  'AES-256-GCM encrypted (src/lib/whatsapp/encryption.ts) "<phone_number_id>:<pin>". The two-step PIN ConvoReal set when it registered that number during Embedded Signup; needed to register the same number again, and ignored for any other number.';
