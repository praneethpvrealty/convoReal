-- ============================================================
-- whatsapp_number_profiles: keep each number's two-step PIN
--
-- whatsapp_config holds one live number, so connecting a second number
-- through Embedded Signup overwrote the PIN ConvoReal had set on the
-- first. Connecting the first again then registered it with a new PIN,
-- which Meta refuses. The PIN is kept with the saved number as well, in
-- the same form as whatsapp_config.two_step_pin.
--
-- Nullable. Existing rows are untouched.
-- ============================================================

ALTER TABLE public.whatsapp_number_profiles
  ADD COLUMN IF NOT EXISTS two_step_pin TEXT;

COMMENT ON COLUMN public.whatsapp_number_profiles.two_step_pin IS
  'AES-256-GCM encrypted (src/lib/whatsapp/encryption.ts) "<phone_number_id>:<pin>". The two-step PIN ConvoReal set when it registered this number during Embedded Signup; read back when the number is connected again.';
