-- Password reset looks a login up by email or id. `state` changes whenever the
-- password or email does, so a reset link signed with it works only once.
CREATE OR REPLACE FUNCTION public.password_reset_login(
  p_email TEXT DEFAULT NULL,
  p_user_id UUID DEFAULT NULL
)
RETURNS TABLE (user_id UUID, state TEXT)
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
         )
    FROM auth.users u
   WHERE u.deleted_at IS NULL
     AND NOT u.is_sso_user
     AND (u.id = p_user_id OR lower(u.email) = lower(btrim(p_email)))
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.password_reset_login(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.password_reset_login(TEXT, UUID) TO service_role;
