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
-- nothing fills them in. Service role only.
--
-- payment_refunds holds Stripe refunds too. Its razorpay_* columns
-- hold that gateway's ids: the refund (re_), the payment intent (pi_)
-- and the checkout session (cs_).
--
-- Additive: a new table and a new column with a default. Apply it
-- before the app version that uses it. Idempotent.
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
REVOKE ALL ON TABLE public.billing_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.billing_payments TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.billing_payments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS gateway TEXT NOT NULL DEFAULT 'razorpay'
  CHECK (gateway IN ('razorpay', 'stripe'));
