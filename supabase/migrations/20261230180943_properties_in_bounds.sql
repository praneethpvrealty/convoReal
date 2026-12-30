-- The listings inside a latitude/longitude box, for the near search on
-- web and mobile. The box is centred on the position searched from, so as
-- PostgREST filters it put that position in the request URL; as arguments
-- of a POST it travels in the body. SECURITY INVOKER with no SET clause,
-- like contacts_listable, so it is inlined into the caller's query and
-- RLS on properties applies exactly as it does to a direct read.

CREATE FUNCTION public.properties_in_bounds(
  p_account_id UUID,
  p_min_lat DOUBLE PRECISION,
  p_max_lat DOUBLE PRECISION,
  p_min_lng DOUBLE PRECISION,
  p_max_lng DOUBLE PRECISION
)
RETURNS SETOF public.properties
LANGUAGE sql
STABLE
AS $$
  SELECT p.*
  FROM public.properties p
  WHERE p.account_id = p_account_id
    AND p.latitude >= p_min_lat
    AND p.latitude <= p_max_lat
    AND p.longitude >= p_min_lng
    AND p.longitude <= p_max_lng;
$$;

COMMENT ON FUNCTION public.properties_in_bounds(UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) IS
  'One account''s listings inside a latitude/longitude box, called by POST so the box stays out of the request URL. PostgREST filters, limits and embeds apply on top.';

REVOKE ALL ON FUNCTION public.properties_in_bounds(UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.properties_in_bounds(UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM anon;
GRANT EXECUTE ON FUNCTION public.properties_in_bounds(UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.properties_in_bounds(UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO service_role;
