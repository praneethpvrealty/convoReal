-- ============================================================
-- billing_invoices: the GST invoices we issue for payments to us
--
-- A credit top-up or a paid flow charged with GST gets one invoice,
-- once its payment is saved in billing_payments. Plan payments are not
-- covered: how much of one is GST is not recorded anywhere here.
--
-- billing_invoice_seller is who issues them. It is one row, typed in
-- by a platform admin, and starts empty. Nothing is issued until it is
-- there and switched on.
--
-- issue_billing_invoice is the only way an invoice is made, for the
-- service role too. It copies the seller, the customer and the amounts
-- as they are at that moment, so a later change to any of them never
-- changes an invoice. Numbers run PREFIX/27-28/00001 in each financial
-- year, and the last one used is kept in billing_invoice_series, apart
-- from the invoices: those are deleted with their workspace, and their
-- numbers must not be used again.
--
-- Additive: three new tables and five new functions. Apply it after
-- 20270101140501 and before the app version that uses it. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.billing_invoice_seller (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  legal_name TEXT NOT NULL CHECK (btrim(legal_name) <> ''),
  address_lines TEXT[] NOT NULL CHECK (cardinality(address_lines) BETWEEN 1 AND 6),
  -- Its first two digits are the State we are registered in.
  gstin TEXT NOT NULL CHECK (gstin ~ '^[0-9]{2}[0-9A-Z]{13}$'),
  sac TEXT NOT NULL CHECK (sac ~ '^[0-9]{4,8}$'),
  -- Short, so a number stays within the 16 characters GST allows.
  number_prefix TEXT NOT NULL CHECK (number_prefix ~ '^[A-Z0-9]{1,4}$'),
  issuing BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.billing_invoice_series (
  number_prefix TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  last_number INTEGER NOT NULL CHECK (last_number BETWEEN 1 AND 99999),
  PRIMARY KEY (number_prefix, financial_year)
);

CREATE TABLE IF NOT EXISTS public.billing_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  billing_payment_id UUID NOT NULL UNIQUE
    REFERENCES public.billing_payments(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL UNIQUE CHECK (length(invoice_number) <= 16),
  invoice_date DATE NOT NULL,
  seller_name TEXT NOT NULL,
  seller_address_lines TEXT[] NOT NULL,
  seller_gstin TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_address_lines TEXT[] NOT NULL,
  customer_gstin TEXT,
  -- GST State code of the customer's billing address.
  place_of_supply_code TEXT NOT NULL,
  description TEXT NOT NULL,
  sac TEXT NOT NULL,
  currency TEXT NOT NULL,
  -- In the currency's smallest unit.
  taxable_amount INTEGER NOT NULL CHECK (taxable_amount > 0),
  gst_rate NUMERIC(5, 2) NOT NULL CHECK (gst_rate > 0),
  cgst INTEGER NOT NULL CHECK (cgst >= 0),
  sgst INTEGER NOT NULL CHECK (sgst >= 0),
  igst INTEGER NOT NULL CHECK (igst >= 0),
  total INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT billing_invoices_adds_up
    CHECK (taxable_amount + cgst + sgst + igst = total),
  CONSTRAINT billing_invoices_one_kind_of_gst
    CHECK (igst = 0 OR (cgst = 0 AND sgst = 0))
);

CREATE INDEX IF NOT EXISTS idx_billing_invoices_account
  ON public.billing_invoices (account_id, created_at DESC);

ALTER TABLE public.billing_invoice_seller ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_invoice_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_invoice_seller,
  public.billing_invoice_series, public.billing_invoices
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.billing_invoice_seller
  TO service_role;
GRANT SELECT ON TABLE public.billing_invoices TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.billing_invoice_seller
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.billing_invoice_is_final()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Invoice % cannot be changed', OLD.invoice_number;
END;
$$;

CREATE OR REPLACE TRIGGER billing_invoice_is_final
  BEFORE UPDATE ON public.billing_invoices
  FOR EACH ROW EXECUTE FUNCTION public.billing_invoice_is_final();

-- What a payment was for, and the GST in it as its order recorded it.
-- No row for a plan payment, or for an order that had no GST added.
CREATE OR REPLACE FUNCTION public.billing_payment_gst(p_payment_id UUID)
RETURNS TABLE (
  description TEXT,
  taxable_amount INTEGER,
  gst_rate NUMERIC,
  gst_amount INTEGER
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(k.credits || ' ', '') || 'AI credits',
    o.taxable_amount, o.gst_rate, o.gst_amount
  FROM billing_payments p
  JOIN razorpay_orders o
    ON o.order_id = p.order_id AND o.account_id = p.account_id
  LEFT JOIN credit_packages k ON k.key = o.package_key
  WHERE p.id = p_payment_id AND p.kind = 'credit_topup'
    AND p.gateway = 'razorpay' AND o.gst_amount > 0
  UNION ALL
  SELECT 'WhatsApp flow: ' || m.name,
    a.taxable_amount, a.gst_rate, a.gst_amount
  FROM billing_payments p
  JOIN account_marketplace_items a
    ON a.razorpay_order_id = p.order_id AND a.account_id = p.account_id
  JOIN marketplace_items m ON m.id = a.marketplace_item_id
  WHERE p.id = p_payment_id AND p.kind = 'marketplace'
    AND p.gateway = 'razorpay' AND a.gst_amount > 0
$$;

-- Why a payment that has GST in it cannot be invoiced now, or NULL:
--   off               our own details are missing or switched off
--   amount_differs    what was paid is not what the order says
--   refunded          money was paid back before it had an invoice
--   no_details        the customer has no billing details
--   outside_india     the customer's billing address is abroad
CREATE OR REPLACE FUNCTION public.billing_invoice_hold(p_payment_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM billing_invoice_seller WHERE issuing)
      THEN 'off'
    WHEN p.currency IS DISTINCT FROM 'INR'
      OR p.amount IS DISTINCT FROM g.taxable_amount + g.gst_amount
      THEN 'amount_differs'
    WHEN EXISTS (
      SELECT 1 FROM payment_refunds r
      WHERE r.gateway = p.gateway AND r.razorpay_payment_id = p.payment_id
        AND r.status <> 'failed'
    ) THEN 'refunded'
    WHEN d.account_id IS NULL THEN 'no_details'
    WHEN d.state_code IS NULL THEN 'outside_india'
  END
  FROM billing_payments p
  CROSS JOIN LATERAL billing_payment_gst(p.id) g
  LEFT JOIN billing_details d ON d.account_id = p.account_id
  WHERE p.id = p_payment_id
$$;

-- Issues the invoice of a payment, once. Returns 'issued', also when it
-- already was; 'no_gst' when no GST is recorded for it, as for a plan
-- payment; or what billing_invoice_hold says.
CREATE OR REPLACE FUNCTION public.issue_billing_invoice(
  p_gateway TEXT,
  p_payment_id TEXT
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  paid billing_payments%ROWTYPE;
  seller billing_invoice_seller%ROWTYPE;
  customer billing_details%ROWTYPE;
  bought RECORD;
  today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  starts INTEGER;
  year_name TEXT;
  next_number INTEGER;
  same_state BOOLEAN;
  hold TEXT;
BEGIN
  SELECT * INTO paid FROM billing_payments
  WHERE gateway = p_gateway AND payment_id = p_payment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment % is not saved', p_payment_id;
  END IF;

  SELECT * INTO bought FROM billing_payment_gst(paid.id);
  IF NOT FOUND THEN
    RETURN 'no_gst';
  END IF;

  -- Held to the end, so invoices are made one at a time and their
  -- numbers follow each other with no gap.
  SELECT * INTO seller FROM billing_invoice_seller FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM billing_invoices WHERE billing_payment_id = paid.id
  ) THEN
    RETURN 'issued';
  END IF;
  hold := billing_invoice_hold(paid.id);
  IF hold IS NOT NULL THEN
    RETURN hold;
  END IF;
  SELECT * INTO customer FROM billing_details
  WHERE account_id = paid.account_id;

  -- April to March, as financialYearFor() in src/lib/invoices.
  starts := EXTRACT(YEAR FROM today - INTERVAL '3 months')::int;
  year_name := LPAD((starts % 100)::text, 2, '0') || '-'
    || LPAD(((starts + 1) % 100)::text, 2, '0');
  INSERT INTO billing_invoice_series AS s
    (number_prefix, financial_year, last_number)
  VALUES (seller.number_prefix, year_name, 1)
  ON CONFLICT (number_prefix, financial_year)
    DO UPDATE SET last_number = s.last_number + 1
  RETURNING last_number INTO next_number;

  same_state := left(seller.gstin, 2) = customer.state_code;
  INSERT INTO billing_invoices (
    account_id, billing_payment_id, invoice_number, invoice_date,
    seller_name, seller_address_lines, seller_gstin,
    customer_name, customer_address_lines, customer_gstin,
    place_of_supply_code, description, sac, currency,
    taxable_amount, gst_rate, cgst, sgst, igst, total
  ) VALUES (
    paid.account_id, paid.id,
    seller.number_prefix || '/' || year_name || '/'
      || LPAD(next_number::text, 5, '0'),
    today,
    seller.legal_name, seller.address_lines, seller.gstin,
    customer.billing_name, customer.address_lines, customer.gstin,
    customer.state_code, bought.description, seller.sac, paid.currency,
    bought.taxable_amount, bought.gst_rate,
    CASE WHEN same_state THEN bought.gst_amount - bought.gst_amount / 2 ELSE 0 END,
    CASE WHEN same_state THEN bought.gst_amount / 2 ELSE 0 END,
    CASE WHEN same_state THEN 0 ELSE bought.gst_amount END,
    paid.amount
  );
  RETURN 'issued';
END;
$$;

-- Payments that had GST in them and have no invoice, oldest first.
CREATE OR REPLACE FUNCTION public.billing_payments_without_invoice()
RETURNS TABLE (
  gateway TEXT,
  payment_id TEXT,
  account_name TEXT,
  description TEXT,
  amount INTEGER,
  currency TEXT,
  paid_at TIMESTAMPTZ,
  hold TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.gateway, p.payment_id, a.name, g.description, p.amount,
    p.currency, COALESCE(p.paid_at, p.created_at), billing_invoice_hold(p.id)
  FROM billing_payments p
  CROSS JOIN LATERAL billing_payment_gst(p.id) g
  JOIN accounts a ON a.id = p.account_id
  WHERE NOT EXISTS (
    SELECT 1 FROM billing_invoices i WHERE i.billing_payment_id = p.id
  )
  ORDER BY COALESCE(p.paid_at, p.created_at)
  LIMIT 100
$$;

REVOKE ALL ON FUNCTION public.billing_payment_gst(UUID),
  public.billing_invoice_hold(UUID),
  public.issue_billing_invoice(TEXT, TEXT),
  public.billing_payments_without_invoice(),
  public.billing_invoice_is_final()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_billing_invoice(TEXT, TEXT),
  public.billing_payments_without_invoice()
  TO service_role;
