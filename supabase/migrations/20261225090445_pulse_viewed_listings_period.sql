-- The viewed-listings panel ranked every listing by its all-time totals, so a
-- listing nobody had opened in months stayed on top. This function counts only
-- the views inside a period (p_days, NULL for all time) and ranks by unique
-- visitors by default, so one visitor reopening a listing does not lift it.
-- pulse_viewed_properties stays in place for app builds that still call it.
CREATE OR REPLACE FUNCTION public.pulse_viewed_listings(
  p_account_id UUID,
  p_sort TEXT DEFAULT 'visitors_desc',
  p_days INT DEFAULT 30,
  p_limit INT DEFAULT 500
)
RETURNS TABLE (
  property_id UUID,
  title TEXT,
  property_code TEXT,
  price NUMERIC,
  views_count BIGINT,
  unique_views_count BIGINT,
  last_viewed_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.title,
    p.property_code,
    p.price,
    count(*),
    count(DISTINCT e.session_key),
    max(e.created_at)
  FROM showcase_events e
  JOIN properties p
    ON p.id = e.property_id
   AND p.account_id = p_account_id
  WHERE e.account_id = p_account_id
    AND e.event_type = 'view_property'
    AND (
      p_days IS NULL
      OR e.created_at >= now() - make_interval(days => GREATEST(p_days, 1))
    )
    AND is_account_member(p_account_id)
  GROUP BY p.id, p.title, p.property_code, p.price
  ORDER BY
    CASE WHEN p_sort = 'views_desc' THEN count(*) END DESC,
    CASE WHEN p_sort = 'views_asc' THEN count(*) END ASC,
    CASE WHEN p_sort = 'recent_desc' THEN max(e.created_at) END DESC,
    CASE WHEN p_sort = 'recent_asc' THEN max(e.created_at) END ASC,
    count(DISTINCT e.session_key) DESC,
    count(*) DESC,
    max(e.created_at) DESC,
    p.id
  LIMIT LEAST(GREATEST(p_limit, 1), 500);
$$;

COMMENT ON FUNCTION public.pulse_viewed_listings(UUID, TEXT, INT, INT) IS
  'Showcase listings viewed in the last p_days days (NULL for all time) with view, unique-session and last-view columns, sorted by unique visitors, views or last view.';

REVOKE ALL ON FUNCTION public.pulse_viewed_listings(UUID, TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pulse_viewed_listings(UUID, TEXT, INT, INT) TO authenticated;
