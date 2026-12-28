-- ============================================================
-- 20261227071500_referral_grants_atomic.sql
-- Referral bonuses reach the wallet, once each.
--
-- 1. grant_referral_credits_tx (089) raised the referral bucket in one
--    statement and total_credits in the next. credit_wallets_check is
--    tested after every statement, so the first one was always refused
--    and no welcome, upgrade or passive bonus was ever granted. 097 and
--    163 fixed the same mistake in the other credit functions. Both
--    columns now move in one statement; nothing else changes.
--
-- 2. The app recorded each referral step and granted its credits in
--    separate calls. With the grant working, a call lost between the
--    two would lose a bonus or pay it twice. Each step below records
--    and grants in one transaction, and only from the state it expects,
--    so a failed one can be run again and a repeated one does nothing.
--
-- The amounts and tier rules stay in src/lib/credits/types.ts.
-- ============================================================

CREATE OR REPLACE FUNCTION public.grant_referral_credits_tx(
  p_account_id UUID,
  p_amount INT,
  p_type TEXT,
  p_related_account_id UUID,
  p_description TEXT,
  p_expires_at TIMESTAMPTZ DEFAULT NULL
) RETURNS TABLE(balance_after INT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w credit_wallets%ROWTYPE;
  v_new_total INT;
BEGIN
  SELECT * INTO w FROM credit_wallets WHERE account_id = p_account_id FOR UPDATE;
  IF w IS NULL THEN
    RAISE EXCEPTION 'No credit_wallets row for account %', p_account_id;
  END IF;

  v_new_total := w.monthly_credits + w.bonus_credits + (w.referral_credits + p_amount) + w.purchased_credits + w.promo_credits;
  UPDATE credit_wallets SET
    referral_credits = w.referral_credits + p_amount,
    total_credits = v_new_total
  WHERE account_id = p_account_id;

  INSERT INTO credit_transactions (account_id, type, bucket, amount, balance_after, related_account_id, description, expires_at)
  VALUES (p_account_id, p_type, 'referral', p_amount, v_new_total, p_related_account_id, p_description, p_expires_at);

  RETURN QUERY SELECT v_new_total;
END;
$$;

-- Records the sign-up with both of its rewards. FALSE when the referee
-- already has a referral.
CREATE OR REPLACE FUNCTION public.record_referral_signup_tx(
  p_referrer_account_id UUID,
  p_referee_account_id UUID,
  p_amount INT,
  p_phone_verified BOOLEAN
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO referrals (referrer_account_id, referee_account_id, status, referee_phone_verified)
  VALUES (p_referrer_account_id, p_referee_account_id, 'pending', p_phone_verified)
  ON CONFLICT (referee_account_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  PERFORM grant_referral_credits_tx(
    p_referee_account_id, p_amount, 'referral_signup', p_referrer_account_id,
    'Welcome bonus for signing up via a referral link', NULL
  );
  PERFORM grant_pending_referral_tx(
    p_referrer_account_id, p_amount, p_referee_account_id,
    'Referral signup reward (pending 7-day activation)'
  );
  RETURN TRUE;
END;
$$;

-- Settles the referrer's pending reward: released when p_void_reason is
-- NULL, voided otherwise. FALSE when the referral is no longer pending,
-- so one that converted meanwhile keeps its state and is never reopened
-- for a second conversion bonus.
CREATE OR REPLACE FUNCTION public.settle_pending_referral_tx(
  p_referral_id UUID,
  p_amount INT,
  p_void_reason TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r referrals%ROWTYPE;
BEGIN
  UPDATE referrals SET
    status = CASE WHEN p_void_reason IS NULL THEN 'active' ELSE 'invalid' END,
    activated_at = CASE WHEN p_void_reason IS NULL THEN NOW() ELSE activated_at END
  WHERE id = p_referral_id AND status = 'pending'
  RETURNING * INTO r;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF p_void_reason IS NULL THEN
    PERFORM promote_pending_referral_tx(r.referrer_account_id, p_amount, r.referee_account_id);
  ELSE
    PERFORM void_pending_referral_tx(r.referrer_account_id, p_amount, r.referee_account_id, p_void_reason);
  END IF;
  RETURN TRUE;
END;
$$;

-- Marks the referral converted, moves the referrer's count and tier and
-- pays the bonus. A referral that converts inside its 7-day window also
-- releases the sign-up reward: nothing looks at it again once it is
-- converted, and paying is proof enough of activity. 'skipped' when it is no longer open; 'stale' when the
-- referrer's count moved after the caller worked out the amount, in
-- which case nothing is written and the caller works it out again.
CREATE OR REPLACE FUNCTION public.convert_referral_tx(
  p_referral_id UUID,
  p_plan TEXT,
  p_amount INT,
  p_paid_count INT,
  p_tier TEXT,
  p_passive_until TIMESTAMPTZ,
  p_signup_amount INT
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r referrals%ROWTYPE;
  v_paid_count INT;
BEGIN
  SELECT * INTO r FROM referrals WHERE id = p_referral_id FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('pending', 'active') THEN
    RETURN 'skipped';
  END IF;

  SELECT paid_referral_count INTO v_paid_count
  FROM credit_wallets WHERE account_id = r.referrer_account_id FOR UPDATE;
  IF v_paid_count IS DISTINCT FROM p_paid_count - 1 THEN
    RETURN 'stale';
  END IF;

  UPDATE referrals SET
    status = 'converted',
    activated_at = COALESCE(activated_at, NOW()),
    converted_at = NOW(),
    referee_plan = p_plan,
    passive_earn_expires_at = p_passive_until
  WHERE id = r.id;
  UPDATE credit_wallets SET
    paid_referral_count = p_paid_count,
    referral_tier = p_tier,
    pending_referral_credits = CASE
      WHEN r.status = 'pending' THEN GREATEST(pending_referral_credits - p_signup_amount, 0)
      ELSE pending_referral_credits
    END
  WHERE account_id = r.referrer_account_id;
  IF r.status = 'pending' THEN
    PERFORM grant_referral_credits_tx(
      r.referrer_account_id, p_signup_amount, 'referral_signup', r.referee_account_id,
      'Referral signup reward released: the referred workspace upgraded', NULL
    );
  END IF;
  PERFORM grant_referral_credits_tx(
    r.referrer_account_id, p_amount, 'referral_upgrade', r.referee_account_id,
    'Referral conversion bonus — referee upgraded to ' || p_plan, NULL
  );
  RETURN 'converted';
END;
$$;

-- Pays month p_month of the passive earnings. FALSE when that month is
-- already paid or the referral is not converted.
CREATE OR REPLACE FUNCTION public.pay_referral_passive_tx(
  p_referral_id UUID,
  p_month INT,
  p_amount INT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r referrals%ROWTYPE;
BEGIN
  UPDATE referrals SET passive_earn_months = p_month
  WHERE id = p_referral_id
    AND status = 'converted'
    AND passive_earn_months = p_month - 1
  RETURNING * INTO r;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  PERFORM grant_referral_credits_tx(
    r.referrer_account_id, p_amount, 'referral_passive', r.referee_account_id,
    'Passive referral earnings — month ' || p_month, NULL
  );
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.record_referral_signup_tx(UUID, UUID, INT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_pending_referral_tx(UUID, INT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.convert_referral_tx(UUID, TEXT, INT, INT, TEXT, TIMESTAMPTZ, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pay_referral_passive_tx(UUID, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_referral_signup_tx(UUID, UUID, INT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_pending_referral_tx(UUID, INT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.convert_referral_tx(UUID, TEXT, INT, INT, TEXT, TIMESTAMPTZ, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.pay_referral_passive_tx(UUID, INT, INT) TO service_role;
