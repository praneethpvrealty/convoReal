-- ============================================================
-- 20261227080000_deleted_workspace_payments.sql
-- A minimal record of what a workspace paid ConvoReal, kept after the
-- workspace is deleted.
--
-- Deleting an accounts row cascades to razorpay_orders,
-- subscription_events and credit_transactions, which are ConvoReal's own
-- sales records. A BEFORE DELETE trigger on accounts copies one row per
-- payment first, in the same transaction, so every path that deletes a
-- workspace is covered and none can delete one without it.
--
-- Kept: the workspace id, what was bought, the amount and currency, the
-- gateway with its payment and order or subscription references, and
-- the payment and deletion times. Nothing names a person or a business,
-- and nothing from the brokerage's own records is copied. The row is not
-- anonymous: the references match the gateway's records, and the
-- workspace id matches account_lifecycle_log when a platform admin
-- acted on the workspace. /privacy lists the same fields and says so;
-- change both together.
--
-- Razorpay announces one subscription payment twice, as activated and as
-- charged. The bare activation is copied only when no charge for the
-- same plan sits within two days of it, so a payment gives one row.
--
-- amount_minor is NULL where the app never stored the amount: Stripe
-- top-ups, marketplace purchases and a few subscription events. The
-- gateway reference finds it.
--
-- retain_until is 31 March, eight years after the financial year of the
-- payment ends, in Indian time. It is generated, so no row can be
-- stored without one, and the daily cleanup-images cron erases rows
-- past it. The eight years are provisional until an accountant or
-- lawyer confirms them; settle them before this is applied.
--
-- account_id is deliberately not a foreign key, as in
-- account_lifecycle_log (114): the row must outlive the account.
-- Service role only: RLS on, no policies.
--
-- Not additive: it changes what deleting an account does. Apply it
-- after the merge, together with 20261227070500. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS deleted_workspace_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'credits', 'marketplace')),
  product TEXT,
  amount_minor BIGINT,
  currency TEXT,
  gateway TEXT NOT NULL CHECK (gateway IN ('razorpay', 'stripe')),
  gateway_payment_ref TEXT,
  gateway_order_ref TEXT,
  paid_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retain_until DATE NOT NULL GENERATED ALWAYS AS (
    make_date(
      EXTRACT(YEAR FROM (paid_at AT TIME ZONE 'Asia/Kolkata') - INTERVAL '3 months')::INT + 9,
      3,
      31
    )
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_deleted_workspace_payments_account
  ON deleted_workspace_payments (account_id);
CREATE INDEX IF NOT EXISTS idx_deleted_workspace_payments_retain_until
  ON deleted_workspace_payments (retain_until);

ALTER TABLE deleted_workspace_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON deleted_workspace_payments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON deleted_workspace_payments TO service_role;

CREATE OR REPLACE FUNCTION public.keep_deleted_workspace_payments()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO deleted_workspace_payments
    (account_id, kind, product, amount_minor, currency, gateway, gateway_payment_ref, gateway_order_ref, paid_at)
  WITH notices AS (
    SELECT
      e.id,
      e.to_plan,
      e.created_at,
      CASE
        WHEN e.metadata->>'amount' ~ '^[0-9]{1,15}$' THEN (e.metadata->>'amount')::BIGINT
      END AS amount,
      CASE WHEN e.razorpay_event_id NOT LIKE '%:%' THEN e.razorpay_event_id END AS payment_ref,
      COALESCE(
        e.metadata->>'duplicate_subscription',
        e.metadata->>'razorpay_subscription_id',
        CASE WHEN e.razorpay_event_id LIKE '%:%' THEN split_part(e.razorpay_event_id, ':', 2) END
      ) AS subscription_ref
    FROM subscription_events e
    WHERE e.account_id = OLD.id
      AND e.event_type IN ('payment_succeeded', 'subscription_activated')
  ),
  marked AS (
    SELECT n.*, (n.amount IS NOT NULL OR COALESCE(n.payment_ref, '') LIKE 'pay\_%') AS is_charge
    FROM notices n
  )
  SELECT
    OLD.id,
    'subscription',
    m.to_plan,
    m.amount,
    CASE WHEN m.amount IS NOT NULL THEN 'INR' END,
    'razorpay',
    m.payment_ref,
    m.subscription_ref,
    m.created_at
  FROM marked m
  WHERE m.is_charge
    OR NOT EXISTS (
      SELECT 1
      FROM marked o
      WHERE o.id <> m.id
        AND o.to_plan IS NOT DISTINCT FROM m.to_plan
        AND o.created_at BETWEEN m.created_at - INTERVAL '2 days' AND m.created_at + INTERVAL '2 days'
        AND (o.is_charge OR (o.created_at, o.id) < (m.created_at, m.id))
    );

  INSERT INTO deleted_workspace_payments
    (account_id, kind, product, amount_minor, currency, gateway, gateway_payment_ref, gateway_order_ref, paid_at)
  SELECT
    OLD.id,
    'credits',
    COALESCE(o.package_key, c.description),
    o.amount,
    o.currency,
    c.payment_gateway,
    c.gateway_payment_id,
    c.gateway_order_id,
    c.created_at
  FROM credit_transactions c
  LEFT JOIN razorpay_orders o
    ON o.order_id = c.gateway_order_id AND o.account_id = c.account_id
  WHERE c.account_id = OLD.id
    AND c.type = 'purchase'
    AND c.payment_gateway IS NOT NULL;

  INSERT INTO deleted_workspace_payments
    (account_id, kind, product, amount_minor, currency, gateway, gateway_payment_ref, gateway_order_ref, paid_at)
  SELECT
    OLD.id,
    'credits',
    o.package_key,
    o.amount,
    o.currency,
    'razorpay',
    o.payment_id,
    o.order_id,
    o.updated_at
  FROM razorpay_orders o
  WHERE o.account_id = OLD.id
    AND o.status = 'paid'
    AND NOT EXISTS (
      SELECT 1 FROM credit_transactions c
      WHERE c.account_id = OLD.id
        AND c.type = 'purchase'
        AND c.gateway_order_id = o.order_id
    );

  INSERT INTO deleted_workspace_payments
    (account_id, kind, product, gateway, gateway_payment_ref, gateway_order_ref, paid_at)
  SELECT
    OLD.id,
    'marketplace',
    m.name,
    'razorpay',
    i.razorpay_payment_id,
    i.razorpay_order_id,
    COALESCE(i.purchased_at, i.updated_at)
  FROM account_marketplace_items i
  JOIN marketplace_items m ON m.id = i.marketplace_item_id
  WHERE i.account_id = OLD.id
    AND i.razorpay_payment_id IS NOT NULL;

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.keep_deleted_workspace_payments() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER keep_deleted_workspace_payments_before_delete
  BEFORE DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.keep_deleted_workspace_payments();
