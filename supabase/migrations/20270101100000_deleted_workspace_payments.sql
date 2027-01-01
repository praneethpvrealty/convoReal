-- ============================================================
-- 20270101100000_deleted_workspace_payments.sql
-- A minimal record of what a workspace paid ConvoReal, and of what was
-- refunded, kept after the workspace is deleted.
--
-- Deleting an accounts row cascades to billing_payments and
-- payment_refunds, which record ConvoReal's own sales, and to the older
-- razorpay_orders, subscription_events and credit_transactions. A BEFORE
-- DELETE trigger on accounts copies one row per payment and per processed
-- refund first, in the same transaction, so every path that deletes a
-- workspace is covered and none can delete one without it. A payment
-- being saved at that moment is either copied or not saved at all.
--
-- Kept: the workspace id, what was bought, the amount and currency, the
-- gateway with its payment, refund and order or subscription references,
-- and the payment and deletion times. Nothing names a person or a
-- business, and nothing from the brokerage's own records is copied. The
-- row is not anonymous: the references match the gateway's records, and
-- the workspace id matches account_lifecycle_log, which has an entry for
-- every deletion by an owner or a platform admin. /privacy lists the
-- same fields and says so; change both together.
--
-- This is a cross-reference, not a set of books. It has no invoice
-- number, customer, place of supply or tax, so it cannot replace the
-- invoices and accounts ConvoReal must keep elsewhere.
--
-- A payment in billing_payments is copied from there, with the amount,
-- currency and date the gateway reported. That table does not say which
-- plan, pack or item was bought, so the name comes from the older tables,
-- or stays NULL. Razorpay's invoice id is not copied: the payment id
-- already leads to it.
--
-- Payments made before that table existed, and any it is missing, are
-- copied from the older tables. One found in both gives one row: it is
-- matched on its payment, order or subscription id, or for a plan notice
-- that names no payment, on its amount, within two days. Razorpay also
-- announced one plan payment twice, as activated and as charged, so a
-- bare activation is copied only when no charge for the same plan sits
-- within two days of it.
--
-- amount_minor is NULL where neither the gateway nor the app stored the
-- amount: older Stripe top-ups, older marketplace purchases and a few
-- older plan payments. It is never filled from today's price list.
-- paid_at is when the gateway says it was paid, or when the app recorded
-- it if that is all there is.
--
-- retain_until is 31 March, seven years after the end of the financial
-- year of the payment (or refund), in Indian time. It counts from that
-- year, never from the deletion. The basis, what it does not cover and
-- the open questions are in docs/deleted-workspace-payment-retention.md.
-- The period is provisional: nobody qualified has confirmed it, and it
-- can be too short for GST, whose 72 months run from the due date of the
-- annual return, when that date is extended.
--
-- So nothing is erased to begin with: this migration adds a hold over
-- every record. End it only as that note describes.
--
-- deleted_workspace_payment_holds keeps matching rows past that date, for
-- an audit, appeal, investigation or claim. The service role cannot
-- delete a payment row itself: only the function below can, and it skips
-- every row under a hold.
--
-- account_id is deliberately not a foreign key, as in
-- account_lifecycle_log (114): the row must outlive the account.
-- Service role only: RLS on, no policies.
--
-- Not additive: it changes what deleting an account does. Apply it
-- after the merge, and after 20261230182500_billing_payments. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS deleted_workspace_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL,
  entry TEXT NOT NULL DEFAULT 'payment' CHECK (entry IN ('payment', 'refund')),
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'credits', 'marketplace')),
  product TEXT,
  amount_minor BIGINT,
  currency TEXT,
  gateway TEXT NOT NULL CHECK (gateway IN ('razorpay', 'stripe')),
  gateway_payment_ref TEXT,
  gateway_order_ref TEXT,
  gateway_refund_ref TEXT,
  -- For a refund, when the refund was made.
  paid_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retain_until DATE NOT NULL GENERATED ALWAYS AS (
    make_date(
      EXTRACT(YEAR FROM (paid_at AT TIME ZONE 'Asia/Kolkata') - INTERVAL '3 months')::INT + 8,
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
GRANT SELECT ON deleted_workspace_payments TO service_role;

-- A blank account_id, paid_from or paid_to matches every workspace or
-- date, and a blank keep_until has no end, so a hold with nothing filled
-- in keeps everything. It also covers rows copied after it was made. End
-- one by setting keep_until; it cannot be deleted. Never name a person
-- in reason.
CREATE TABLE IF NOT EXISTS deleted_workspace_payment_holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID,
  paid_from DATE,
  paid_to DATE,
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  keep_until DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (paid_from <= paid_to)
);

ALTER TABLE deleted_workspace_payment_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON deleted_workspace_payment_holds FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON deleted_workspace_payment_holds TO service_role;
GRANT UPDATE (keep_until) ON deleted_workspace_payment_holds TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON deleted_workspace_payment_holds
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

INSERT INTO deleted_workspace_payment_holds (reason)
SELECT 'Retention period not confirmed'
WHERE NOT EXISTS (
  SELECT 1
  FROM deleted_workspace_payment_holds
  WHERE reason = 'Retention period not confirmed'
);

-- The lock makes a hold being added or extended at the same moment count:
-- the erase waits for it to be saved, then reads the holds. That needs a
-- fresh view of the table after the wait, which only READ COMMITTED
-- gives. A hold saved after the erase has begun waits for it instead, and
-- cannot bring back what it erased. If a hold stays unsaved for five
-- seconds the erase fails, erasing nothing, and runs again the next day.
CREATE OR REPLACE FUNCTION public.erase_expired_deleted_workspace_payments()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET lock_timeout = '5s'
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_erased INTEGER;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'erase_expired_deleted_workspace_payments needs READ COMMITTED';
  END IF;

  LOCK TABLE deleted_workspace_payment_holds IN SHARE MODE;

  DELETE FROM deleted_workspace_payments p
  WHERE p.retain_until < v_today
    AND NOT EXISTS (
      SELECT 1
      FROM deleted_workspace_payment_holds h
      WHERE (h.account_id IS NULL OR h.account_id = p.account_id)
        AND (h.paid_from IS NULL OR (p.paid_at AT TIME ZONE 'Asia/Kolkata')::DATE >= h.paid_from)
        AND (h.paid_to IS NULL OR (p.paid_at AT TIME ZONE 'Asia/Kolkata')::DATE <= h.paid_to)
        AND (h.keep_until IS NULL OR h.keep_until >= v_today)
    );
  GET DIAGNOSTICS v_erased = ROW_COUNT;
  RETURN v_erased;
END;
$$;

REVOKE ALL ON FUNCTION public.erase_expired_deleted_workspace_payments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erase_expired_deleted_workspace_payments() TO service_role;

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
  ),
  saved AS (
    SELECT p.*, COALESCE(p.paid_at, p.created_at) AS dated
    FROM billing_payments p
    WHERE p.account_id = OLD.id
      AND p.kind = 'subscription'
  ),
  matched AS (
    SELECT s.id AS saved_id, m.id AS notice_id, m.to_plan,
      m.payment_ref IS NOT DISTINCT FROM s.payment_id AS by_id,
      GREATEST(s.dated, m.created_at) - LEAST(s.dated, m.created_at) AS apart
    FROM saved s
    JOIN marked m
      ON m.payment_ref = s.payment_id
      OR (
        COALESCE(m.payment_ref, '') NOT LIKE 'pay\_%'
        AND m.created_at BETWEEN s.dated - INTERVAL '2 days' AND s.dated + INTERVAL '2 days'
        AND (m.subscription_ref = s.subscription_id OR m.amount = s.amount)
        AND (m.subscription_ref = s.subscription_id) IS NOT FALSE
        AND (m.amount = s.amount) IS NOT FALSE
      )
  )
  SELECT
    OLD.id,
    'subscription',
    (
      SELECT x.to_plan
      FROM matched x
      WHERE x.saved_id = s.id AND x.to_plan IS NOT NULL
      ORDER BY x.by_id DESC, x.apart
      LIMIT 1
    ),
    s.amount,
    s.currency,
    s.gateway,
    s.payment_id,
    COALESCE(s.subscription_id, s.order_id),
    s.dated
  FROM saved s
  UNION ALL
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
  WHERE NOT EXISTS (SELECT 1 FROM matched x WHERE x.notice_id = m.id)
    AND (
      m.is_charge
      OR NOT EXISTS (
        SELECT 1
        FROM marked o
        WHERE o.id <> m.id
          AND o.to_plan IS NOT DISTINCT FROM m.to_plan
          AND o.created_at BETWEEN m.created_at - INTERVAL '2 days' AND m.created_at + INTERVAL '2 days'
          AND (o.is_charge OR (o.created_at, o.id) < (m.created_at, m.id))
      )
    );

  INSERT INTO deleted_workspace_payments
    (account_id, kind, product, amount_minor, currency, gateway, gateway_payment_ref, gateway_order_ref, paid_at)
  SELECT
    OLD.id,
    CASE p.kind WHEN 'credit_topup' THEN 'credits' ELSE p.kind END,
    CASE p.kind
      WHEN 'credit_topup' THEN COALESCE(
        (
          SELECT o.package_key
          FROM razorpay_orders o
          WHERE o.account_id = OLD.id
            AND p.gateway = 'razorpay'
            AND (o.order_id = p.order_id OR o.payment_id = p.payment_id)
          ORDER BY (o.order_id = p.order_id) IS TRUE DESC
          LIMIT 1
        ),
        (
          SELECT c.description
          FROM credit_transactions c
          WHERE c.account_id = OLD.id
            AND c.type = 'purchase'
            AND c.payment_gateway = p.gateway
            AND (c.gateway_order_id = p.order_id OR c.gateway_payment_id = p.payment_id)
          ORDER BY (c.gateway_order_id = p.order_id) IS TRUE DESC
          LIMIT 1
        )
      )
      ELSE (
        SELECT m.name
        FROM account_marketplace_items i
        JOIN marketplace_items m ON m.id = i.marketplace_item_id
        WHERE i.account_id = OLD.id
          AND p.gateway = 'razorpay'
          AND (i.razorpay_order_id = p.order_id OR i.razorpay_payment_id = p.payment_id)
        ORDER BY (i.razorpay_order_id = p.order_id) IS TRUE DESC
        LIMIT 1
      )
    END,
    p.amount,
    p.currency,
    p.gateway,
    p.payment_id,
    p.order_id,
    COALESCE(p.paid_at, p.created_at)
  FROM billing_payments p
  WHERE p.account_id = OLD.id
    AND p.kind <> 'subscription';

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
    AND c.payment_gateway IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM billing_payments p
      WHERE p.account_id = OLD.id
        AND p.gateway = c.payment_gateway
        AND (p.payment_id = c.gateway_payment_id OR p.order_id = c.gateway_order_id)
    );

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
    )
    AND NOT EXISTS (
      SELECT 1 FROM billing_payments p
      WHERE p.account_id = OLD.id
        AND p.gateway = 'razorpay'
        AND (p.payment_id = o.payment_id OR p.order_id = o.order_id)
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
    AND i.razorpay_payment_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM billing_payments p
      WHERE p.account_id = OLD.id
        AND p.gateway = 'razorpay'
        AND p.payment_id = i.razorpay_payment_id
    );

  INSERT INTO deleted_workspace_payments
    (account_id, entry, kind, amount_minor, currency, gateway, gateway_payment_ref, gateway_order_ref, gateway_refund_ref, paid_at)
  SELECT
    OLD.id,
    'refund',
    CASE r.kind WHEN 'credit_topup' THEN 'credits' ELSE r.kind END,
    r.amount,
    r.currency,
    r.gateway,
    r.razorpay_payment_id,
    r.razorpay_order_id,
    r.razorpay_refund_id,
    r.refunded_at
  FROM payment_refunds r
  WHERE r.account_id = OLD.id
    AND r.kind <> 'unmatched'
    AND r.status = 'processed';

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.keep_deleted_workspace_payments() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER keep_deleted_workspace_payments_before_delete
  BEFORE DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.keep_deleted_workspace_payments();
