-- ============================================================
-- billing_details: who a workspace is billed as by ConvoReal
--
-- One row per workspace, entered by its owner: a billing name, an
-- address, the country, and for India the State and a GSTIN if there
-- is one. Nothing fills it in from the workspace name, a profile or
-- invoice_settings, which is the letterhead of the invoices the
-- brokerage sends its own customers.
--
-- Only the server reads and writes it, through
-- /api/billing/details, which is for the owner alone. The constraints
-- repeat what that route checks, so a row is always complete.
--
-- Additive: one new table. Apply it before the app version that uses
-- it, because that version will not start a payment it cannot check.
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.billing_details (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  billing_name TEXT NOT NULL CHECK (btrim(billing_name) <> ''),
  address_lines TEXT[] NOT NULL CHECK (cardinality(address_lines) BETWEEN 1 AND 6),
  country TEXT NOT NULL CHECK (btrim(country) <> ''),
  -- GST State code ('29' = Karnataka). Set for India, and only for India.
  state_code TEXT CHECK (state_code ~ '^[0-9]{2}$'),
  gstin TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT billing_details_state_is_indian
    CHECK ((country = 'India') = (state_code IS NOT NULL)),
  CONSTRAINT billing_details_gstin_of_state
    CHECK (gstin IS NULL OR (state_code IS NOT NULL AND left(gstin, 2) = state_code))
);

ALTER TABLE public.billing_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_details FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.billing_details TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.billing_details
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
