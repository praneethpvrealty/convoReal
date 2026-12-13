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
  ORDER BY succeeded DESC, landed DESC, source
  LIMIT 200
$$;

CREATE OR REPLACE FUNCTION public.admin_signup_funnel_totals(p_since TIMESTAMPTZ)
RETURNS TABLE (
  landed BIGINT,
  submitted BIGINT,
  failed BIGINT,
  succeeded BIGINT,
  sources BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'landed'),
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'submitted'),
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'failed'),
    COUNT(DISTINCT a.session_key) FILTER (WHERE a.stage = 'succeeded'),
    COUNT(DISTINCT (COALESCE(a.utm_source, a.source_host, 'direct'), a.utm_medium, a.utm_campaign))
  FROM signup_attempts a
  WHERE p_since IS NULL OR a.created_at >= p_since
$$;

REVOKE ALL ON FUNCTION public.admin_signup_funnel(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_signup_funnel(TIMESTAMPTZ) TO service_role;
REVOKE ALL ON FUNCTION public.admin_signup_funnel_totals(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_signup_funnel_totals(TIMESTAMPTZ) TO service_role;
