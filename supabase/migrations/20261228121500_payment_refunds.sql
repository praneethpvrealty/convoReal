-- ============================================================
-- payment_refunds
--
-- Razorpay's refund events reached the webhook and were dropped: a
-- refund was recorded nowhere, Admin revenue still counted the money
-- and the credits it had bought stayed with the customer.
--
-- One row per Razorpay refund, written by the webhook. The two
-- functions below work out which of the credits a refunded payment
-- bought are still unspent, and take them back when an admin asks.
-- A third feeds Admin → Billing.
--
-- account_id is nullable, unlike other operational tables: a payment
-- can belong to no workspace here, such as one deleted since, and its
-- refund must still be seen. Service role only.
--
-- Additive: a new table and three new functions. Apply it before the
-- app version that uses it. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES public.accounts(id) ON DELETE CASCADE,
  razorpay_refund_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT NOT NULL,
  razorpay_order_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'credit_topup', 'marketplace', 'unmatched')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'processed', 'failed')),
  -- When Razorpay reported the status, so an older event cannot undo it.
  status_at TIMESTAMPTZ NOT NULL,
  -- In the currency's smallest unit, as Razorpay sends them.
  amount INTEGER NOT NULL,
  payment_amount INTEGER,
  currency TEXT NOT NULL DEFAULT 'INR',
  refunded_at TIMESTAMPTZ NOT NULL,
  credits_removed INTEGER NOT NULL DEFAULT 0,
  credits_removed_at TIMESTAMPTZ,
  credits_removed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_refunds_account
  ON public.payment_refunds (account_id);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_refunded_at
  ON public.payment_refunds (refunded_at DESC);

ALTER TABLE public.payment_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payment_refunds TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.payment_refunds
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- The credits a refunded payment bought that are still in the wallet.
-- A bucket does not say which payment its credits came from, so the
-- oldest count as used first: what later payments or admin grants added
-- is never offered.
-- A top-up: what that payment added, less what was already taken back.
-- A plan: the monthly bucket, which each grant resets, and that term's
-- commitment bonus. Nothing is offered once a later payment or an
-- upgrade has granted credits of its own, nor for a duplicate payment,
-- which granted none, and a Starter workspace keeps its free monthly
-- credits.
CREATE OR REPLACE FUNCTION public.refund_unused_credits(p_refund_id UUID)
RETURNS TABLE (bucket TEXT, credits INTEGER)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH refunded AS (
    SELECT r.account_id, r.razorpay_payment_id, r.kind,
           w.monthly_credits, w.bonus_credits, w.purchased_credits,
           w.monthly_reset_at, s.current_period_end
    FROM payment_refunds r
    JOIN credit_wallets w ON w.account_id = r.account_id
    LEFT JOIN subscriptions s ON s.account_id = r.account_id
    WHERE r.id = p_refund_id AND r.status = 'processed'
  ),
  top_ups AS (
    SELECT t.gateway_payment_id, SUM(t.amount) AS left_over,
           MIN(t.created_at) AS bought_at
    FROM refunded p
    JOIN credit_transactions t ON t.account_id = p.account_id
    WHERE p.kind = 'credit_topup'
      AND t.bucket = 'purchased'
      AND t.gateway_payment_id IS NOT NULL
    GROUP BY t.gateway_payment_id
  ),
  plan_payment AS (
    SELECT p.*, e.created_at AS paid_at
    FROM refunded p
    JOIN subscription_events e
      ON e.account_id = p.account_id
     AND e.event_type = 'payment_succeeded'
     AND e.razorpay_event_id = p.razorpay_payment_id
    WHERE p.kind = 'subscription'
      AND NOT COALESCE(e.metadata ? 'duplicate_subscription', FALSE)
      AND NOT EXISTS (
        SELECT 1 FROM subscription_events l
        WHERE l.account_id = e.account_id
          AND l.created_at > e.created_at
          AND (
            (l.event_type = 'payment_succeeded'
              AND NOT COALESCE(l.metadata ? 'duplicate_subscription', FALSE))
            OR (l.event_type = 'admin_override'
              AND l.metadata->>'direction' = 'upgrade')
            -- An upgrade's own charge can be recorded just before it.
            OR (l.event_type = 'upgraded'
              AND l.created_at > e.created_at + INTERVAL '5 minutes')
          )
      )
  ),
  unused AS (
    SELECT 'purchased' AS bucket, LEAST(b.left_over, p.purchased_credits - (
      SELECT COALESCE(SUM(l.left_over), 0) FROM top_ups l
      WHERE l.bought_at > b.bought_at
    )) AS credits
    FROM refunded p
    JOIN top_ups b ON b.gateway_payment_id = p.razorpay_payment_id
    UNION ALL
    -- A plan's grants are due again within a month and never after the
    -- paid term, so a later date is a free refill made on Starter.
    SELECT 'monthly', p.monthly_credits
    FROM plan_payment p
    WHERE p.monthly_reset_at <= LEAST(
      p.current_period_end,
      (SELECT MIN(o.created_at) + INTERVAL '1 month'
         FROM subscription_events o
        WHERE o.account_id = p.account_id
          AND o.event_type = 'admin_override'
          AND o.to_plan = 'starter'
          AND o.created_at > p.paid_at)
    )
    UNION ALL
    -- The grant and the payment's own event are written moments apart,
    -- in either order.
    SELECT 'bonus', LEAST(
      COALESCE(SUM(t.amount) FILTER (
        WHERE t.type = 'commitment_bonus'
           OR t.gateway_payment_id = p.razorpay_payment_id
      ), 0),
      p.bonus_credits
        - COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'admin_grant'), 0)
    )
    FROM plan_payment p
    JOIN credit_transactions t
      ON t.account_id = p.account_id
     AND t.bucket = 'bonus'
     AND t.created_at >= p.paid_at - INTERVAL '5 minutes'
    GROUP BY p.bonus_credits
  )
  SELECT u.bucket, u.credits::INTEGER FROM unused u WHERE u.credits > 0;
$$;

REVOKE ALL ON FUNCTION public.refund_unused_credits(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_unused_credits(UUID) TO service_role;

-- Takes those credits back. The ledger rows carry the payment's id, so
-- the same credits are never taken twice. Returns how many went.
CREATE OR REPLACE FUNCTION public.remove_refunded_credits(
  p_refund_id UUID,
  p_admin_user_id UUID
) RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r payment_refunds%ROWTYPE;
  u RECORD;
  v_total INT;
  v_removed INT := 0;
BEGIN
  SELECT * INTO r FROM payment_refunds WHERE id = p_refund_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM credit_wallets WHERE account_id = r.account_id FOR UPDATE;

  FOR u IN SELECT * FROM refund_unused_credits(p_refund_id) LOOP
    UPDATE credit_wallets SET
      monthly_credits = monthly_credits
        - CASE WHEN u.bucket = 'monthly' THEN u.credits ELSE 0 END,
      bonus_credits = bonus_credits
        - CASE WHEN u.bucket = 'bonus' THEN u.credits ELSE 0 END,
      purchased_credits = purchased_credits
        - CASE WHEN u.bucket = 'purchased' THEN u.credits ELSE 0 END,
      total_credits = total_credits - u.credits
    WHERE account_id = r.account_id
    RETURNING total_credits INTO v_total;

    INSERT INTO credit_transactions (
      account_id, type, bucket, amount, balance_after, description,
      payment_gateway, gateway_payment_id
    ) VALUES (
      r.account_id, 'refund', u.bucket, -u.credits, v_total,
      'Unused credits taken back after a payment refund',
      'razorpay', r.razorpay_payment_id
    );
    v_removed := v_removed + u.credits;
  END LOOP;

  IF v_removed > 0 THEN
    UPDATE payment_refunds SET
      credits_removed = credits_removed + v_removed,
      credits_removed_at = NOW(),
      credits_removed_by = p_admin_user_id
    WHERE id = p_refund_id;
  END IF;
  RETURN v_removed;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_refunded_credits(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_refunded_credits(UUID, UUID) TO service_role;

-- Admin → Billing: the money refunded per month, and the latest refunds.
-- Only refunds of payments that billing_analytics() counts as revenue
-- are added up: plan charges, and top-up orders marked paid.
-- Cross-tenant by design, like billing_analytics(): its only caller is
-- /api/admin/billing-analytics, behind requirePlatformAdmin().
CREATE OR REPLACE FUNCTION public.admin_payment_refunds(p_months INT DEFAULT 12)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH monthly AS (
    SELECT to_char(date_trunc('month', r.refunded_at), 'YYYY-MM') AS month,
           SUM(r.amount) AS refunds_paise
    FROM payment_refunds r
    WHERE r.status = 'processed'
      AND r.refunded_at >= date_trunc('month', now())
        - make_interval(months => GREATEST(p_months, 1) - 1)
      AND (
        r.kind = 'subscription'
        OR (r.kind = 'credit_topup' AND EXISTS (
          SELECT 1 FROM razorpay_orders o
          WHERE o.order_id = r.razorpay_order_id AND o.status = 'paid'
        ))
      )
    GROUP BY 1
  ),
  recent AS (
    SELECT r.id, r.razorpay_refund_id, r.razorpay_payment_id, r.kind,
           r.status, r.amount, r.payment_amount, r.currency, r.refunded_at,
           r.credits_removed, a.name AS account_name,
           COALESCE(s.plan, 'starter') AS plan,
           (SELECT COALESCE(SUM(u.credits), 0)
              FROM refund_unused_credits(r.id) u) AS unused_credits
    FROM payment_refunds r
    LEFT JOIN accounts a ON a.id = r.account_id
    LEFT JOIN subscriptions s ON s.account_id = r.account_id
    ORDER BY r.refunded_at DESC
    LIMIT 50
  )
  SELECT jsonb_build_object(
    'monthly',
      (SELECT COALESCE(jsonb_agg(to_jsonb(m)), '[]'::jsonb) FROM monthly m),
    'recent',
      (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.refunded_at DESC), '[]'::jsonb)
         FROM recent x)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_payment_refunds(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_payment_refunds(INT) TO service_role;
