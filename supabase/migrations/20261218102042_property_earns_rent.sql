-- Whether a listing earns rent: a monthly rental income or an ROI is
-- recorded, or a rent-roll floor (floor_tenancies) carries a monthly
-- rent or a tenant. PostgREST exposes it as a computed field, so
-- GET /api/properties filters with earns_rent=is.true. Mirrored by
-- propertyEarnsRent() in src/lib/inventory/earns-rent.ts (PRP-094).

CREATE OR REPLACE FUNCTION public.earns_rent(p public.properties)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(p.rental_income, 0) > 0
    OR coalesce(p.roi, 0) > 0
    OR CASE
      WHEN jsonb_typeof(p.floor_tenancies) = 'array' THEN EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p.floor_tenancies) AS floor
        WHERE CASE
            WHEN jsonb_typeof(floor -> 'monthly_rent') = 'number'
              THEN (floor ->> 'monthly_rent')::numeric > 0
            ELSE false
          END
          OR nullif(btrim(floor ->> 'tenant_name'), '') IS NOT NULL
      )
      ELSE false
    END
$$;

COMMENT ON FUNCTION public.earns_rent(public.properties) IS
  'Listing earns rent: rental_income or roi above zero, or a rent-roll floor with a monthly rent or a tenant. Computed field for the Inventory Rental income filter (PRP-094).';
