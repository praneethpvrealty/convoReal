CREATE OR REPLACE FUNCTION public.admin_account_activation()
RETURNS TABLE (
  account_id UUID,
  account_name TEXT,
  created_at TIMESTAMPTZ,
  owner_name TEXT,
  owner_email TEXT,
  owner_phone TEXT,
  members BIGINT,
  whatsapp_connected BOOLEAN,
  properties BIGINT,
  contacts BIGINT,
  last_active_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    a.id,
    a.name,
    a.created_at,
    o.full_name,
    o.email,
    o.phone,
    (SELECT COUNT(*) FROM profiles p WHERE p.account_id = a.id),
    EXISTS (
      SELECT 1 FROM whatsapp_config w
      WHERE w.account_id = a.id AND w.status = 'connected'
    ),
    (SELECT COUNT(*) FROM properties pr WHERE pr.account_id = a.id),
    (SELECT COUNT(*) FROM contacts c WHERE c.account_id = a.id),
    (
      SELECT MAX(GREATEST(u.last_sign_in_at, s.refreshed_at AT TIME ZONE 'UTC', s.updated_at))
      FROM profiles p
      JOIN auth.users u ON u.id = p.user_id
      LEFT JOIN auth.sessions s ON s.user_id = u.id
      WHERE p.account_id = a.id
    )
  FROM accounts a
  LEFT JOIN profiles o ON o.user_id = a.owner_user_id
  WHERE a.status IS DISTINCT FROM 'archived'
$$;

REVOKE ALL ON FUNCTION public.admin_account_activation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_account_activation() TO service_role;
