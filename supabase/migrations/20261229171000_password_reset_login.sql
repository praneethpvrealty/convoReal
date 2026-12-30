-- Password reset looks a login up by email or id. `state` changes whenever the
-- password or email does, so a reset link signed with it works only once. The
-- link goes to the stored `email`, never to the address that was typed. The C
-- collation folds A-Z only: other folding turns look-alikes such as the Kelvin
-- sign into plain letters, which would match someone else's address.
CREATE OR REPLACE FUNCTION public.password_reset_login(
  p_email TEXT DEFAULT NULL,
  p_user_id UUID DEFAULT NULL
)
RETURNS TABLE (user_id UUID, state TEXT, email TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id,
         encode(
           sha256(
             convert_to(
               COALESCE(u.encrypted_password, '') || ':' || COALESCE(u.email, ''),
               'UTF8'
             )
           ),
           'hex'
         ),
         u.email::TEXT
    FROM auth.users u
   WHERE u.deleted_at IS NULL
     AND NOT u.is_sso_user
     AND (u.id = p_user_id OR lower(u.email COLLATE "C") = lower(btrim(p_email) COLLATE "C"))
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.password_reset_login(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.password_reset_login(TEXT, UUID) TO service_role;

-- One row while a password change is under way. No foreign key to auth.users:
-- the row is short-lived, belongs to no workspace, and every claim clears the
-- expired ones.
CREATE TABLE IF NOT EXISTS public.password_reset_claims (
  user_id UUID PRIMARY KEY,
  holder UUID NOT NULL DEFAULT gen_random_uuid(),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.password_reset_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.password_reset_claims FROM PUBLIC, anon, authenticated;

-- Returns a holder id to the one caller that may change the password, or NULL
-- when the login has changed since the link was sent or another caller has it.
-- The share lock keeps the login unchanged until the claim is committed. The
-- two minutes must stay longer than maxDuration of the confirm route.
CREATE OR REPLACE FUNCTION public.claim_password_reset(
  p_user_id UUID,
  p_state TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_holder UUID;
BEGIN
  PERFORM 1 FROM auth.users u WHERE u.id = p_user_id FOR SHARE;

  IF NOT EXISTS (
    SELECT 1 FROM public.password_reset_login(p_user_id => p_user_id) l
     WHERE l.state = p_state
  ) THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.password_reset_claims
   WHERE claimed_at < now() - INTERVAL '2 minutes';

  INSERT INTO public.password_reset_claims (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING
  RETURNING holder INTO v_holder;

  RETURN v_holder;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_password_reset(
  p_user_id UUID,
  p_holder UUID
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.password_reset_claims
   WHERE user_id = p_user_id AND holder = p_holder;
$$;

REVOKE ALL ON FUNCTION public.claim_password_reset(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_password_reset(UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.release_password_reset(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_password_reset(UUID, UUID) TO service_role;

-- Supabase Auth ends every session of the login with the password change, but it
-- knows nothing of push registrations, so a signed-out phone would still be sent
-- notifications. They go in the same transaction as a change made under a claim:
-- a refused or failed change leaves them, and one that lands after its answer
-- was lost still removes them. A password changed in Settings has no claim, and
-- the website removes its phones itself.
CREATE OR REPLACE FUNCTION public.clear_devices_after_password_reset()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.password_reset_claims c
     WHERE c.user_id = NEW.id
       AND c.claimed_at >= now() - INTERVAL '2 minutes'
  ) THEN
    DELETE FROM public.notification_devices WHERE user_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_devices_after_password_reset() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER on_auth_user_password_reset
  AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW
  WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
  EXECUTE FUNCTION public.clear_devices_after_password_reset();
