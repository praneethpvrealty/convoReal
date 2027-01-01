-- ============================================================
-- remove_refunded_credits: name the gateway that made the refund
--
-- Every credit row it wrote said 'razorpay'. Stripe refunds are now
-- recorded too, so the row takes the gateway from the refund. Nothing
-- else changes: this is the body from
-- 20261228121500_payment_refunds.sql with that one value replaced.
--
-- Not additive: it replaces a function production already uses. Apply
-- it after 20261230182500_billing_payments.sql, which adds the column
-- it reads, and once the app version that records Stripe refunds is
-- merged. Until then a Stripe refund's credits can still be taken
-- back; only the gateway named on that row is wrong. Idempotent.
-- ============================================================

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
      r.gateway, r.razorpay_payment_id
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
