CREATE OR REPLACE FUNCTION public.admin_signup_funnel(p_since TIMESTAMPTZ)
RETURNS TABLE (
  source TEXT,
  medium TEXT,
  campaign TEXT,
  landed BIGINT,
  submitted BIGINT,
  failed BIGINT,
  succeeded BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE(a.utm_source, a.source_host, 'direct') AS source,
    a.utm_medium AS medium,
    a.utm_campaign AS campaign,
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'landed') AS landed,
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'submitted') AS submitted,
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'failed') AS failed,
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'succeeded') AS succeeded
  FROM signup_attempts a
  WHERE p_since IS NULL OR a.created_at >= p_since
  GROUP BY 1, 2, 3
$$;

REVOKE ALL ON FUNCTION public.admin_signup_funnel(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_signup_funnel(TIMESTAMPTZ) TO service_role;
