-- ============================================================
-- billing_payments, and the gateway of a refund
--
-- What a customer paid was scattered or lost: a plan payment's amount
-- was dropped when Razorpay reported its activation first, an add-on
-- and a Stripe top-up were saved without any amount, and the currency
-- and Razorpay's own invoice id were never saved at all.
--
-- One row per payment received from here on, written by the billing
-- webhooks and by the two screens that confirm a top-up. amount,
-- currency and the rest are only what the gateway reported: a fact it
-- left out stays NULL. Payments made earlier have no row here, and
-- nothing fills them in.
--
-- save_billing_payment is the only way in, for the service role too.
-- Several events and screens can report one payment. The first report
-- decides whose it is, a later one only fills what is still NULL, and
-- one that contradicts the row changes nothing and is named to the
-- caller, so a payment never moves to another workspace.
--
-- payment_refunds holds Stripe refunds too. Its razorpay_* columns
-- hold that gateway's ids: the refund (re_), the payment intent (pi_)
-- and the checkout session (cs_).
--
-- Additive: a new table, a new function and a new column with a
-- default. Apply it before the app version that uses it. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.billing_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'credit_topup', 'marketplace')),
  gateway TEXT NOT NULL CHECK (gateway IN ('razorpay', 'stripe')),
  -- Razorpay's payment id, or Stripe's payment intent.
  payment_id TEXT NOT NULL,
  -- Razorpay's order, or Stripe's checkout session.
  order_id TEXT,
  subscription_id TEXT,
  -- Razorpay's invoice for a plan charge, not one of ours.
  invoice_id TEXT,
  -- In the currency's smallest unit.
  amount INTEGER,
  currency TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gateway, payment_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_payments_account
  ON public.billing_payments (account_id);

ALTER TABLE public.billing_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_payments
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.billing_payments TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.billing_payments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Returns what this report contradicts in the saved row, or an empty
-- array once the row holds everything the report said.
CREATE OR REPLACE FUNCTION public.save_billing_payment(
  p_account_id UUID,
  p_kind TEXT,
  p_gateway TEXT,
  p_payment_id TEXT,
  p_order_id TEXT DEFAULT NULL,
  p_subscription_id TEXT DEFAULT NULL,
  p_invoice_id TEXT DEFAULT NULL,
  p_amount INTEGER DEFAULT NULL,
  p_currency TEXT DEFAULT NULL,
  p_paid_at TIMESTAMPTZ DEFAULT NULL
) RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  saved billing_payments%ROWTYPE;
  conflicts TEXT[];
BEGIN
  INSERT INTO billing_payments (
    account_id, kind, gateway, payment_id, order_id, subscription_id,
    invoice_id, amount, currency, paid_at
  ) VALUES (
    p_account_id, p_kind, p_gateway, p_payment_id, p_order_id,
    p_subscription_id, p_invoice_id, p_amount, p_currency, p_paid_at
  )
  ON CONFLICT (gateway, payment_id) DO NOTHING;
  IF FOUND THEN
    RETURN '{}';
  END IF;

  SELECT * INTO saved FROM billing_payments
  WHERE gateway = p_gateway AND payment_id = p_payment_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment % was deleted while it was being saved', p_payment_id;
  END IF;

  conflicts := array_remove(ARRAY[
    CASE WHEN saved.account_id <> p_account_id THEN 'workspace' END,
    CASE WHEN saved.kind <> p_kind THEN 'kind' END,
    CASE WHEN saved.order_id <> p_order_id THEN 'order' END,
    CASE WHEN saved.subscription_id <> p_subscription_id THEN 'subscription' END,
    CASE WHEN saved.invoice_id <> p_invoice_id THEN 'invoice' END,
    CASE WHEN saved.amount <> p_amount THEN 'amount' END,
    CASE WHEN saved.currency <> p_currency THEN 'currency' END,
    CASE WHEN saved.paid_at <> p_paid_at THEN 'date' END
  ], NULL);
  IF conflicts <> '{}' THEN
    RETURN conflicts;
  END IF;

  UPDATE billing_payments SET
    order_id = COALESCE(order_id, p_order_id),
    subscription_id = COALESCE(subscription_id, p_subscription_id),
    invoice_id = COALESCE(invoice_id, p_invoice_id),
    amount = COALESCE(amount, p_amount),
    currency = COALESCE(currency, p_currency),
    paid_at = COALESCE(paid_at, p_paid_at)
  WHERE id = saved.id;
  RETURN '{}';
END;
$$;

REVOKE ALL ON FUNCTION public.save_billing_payment(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_billing_payment(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TIMESTAMPTZ
) TO service_role;

ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS gateway TEXT NOT NULL DEFAULT 'razorpay'
  CHECK (gateway IN ('razorpay', 'stripe'));
