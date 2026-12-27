SET session_replication_role = replica;
INSERT INTO auth.users (id, email)
SELECT ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@t.test'
FROM generate_series(1, 160) n;
SET session_replication_role = origin;
SET ROLE postgres;
INSERT INTO accounts (id, name, owner_user_id)
SELECT ('10000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'W' || n,
       ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
FROM generate_series(1, 160) n;
INSERT INTO credit_wallets (account_id, referral_code)
SELECT id, 'CODE' || name FROM accounts WHERE name ~ '^W[0-9]+$'
ON CONFLICT DO NOTHING;
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO service_role;
CREATE FUNCTION t.a(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$SELECT ('10000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid$$;
CREATE FUNCTION t.w(n int) RETURNS text LANGUAGE sql AS $$
  SELECT format('pending=%s spendable=%s paid=%s voided=%s', w.pending_referral_credits, w.referral_credits,
    (SELECT coalesce(sum(amount), 0) FROM public.credit_transactions x
      WHERE x.account_id = w.account_id AND x.type = 'referral_signup' AND x.bucket = 'referral'),
    (SELECT count(*) FROM public.credit_transactions x
      WHERE x.account_id = w.account_id AND x.type = 'expiry' AND x.bucket = 'pending_referral'))
  FROM public.credit_wallets w WHERE w.account_id = t.a(n)
$$;
CREATE FUNCTION t.refer(referrer int, referee int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.referrals (referrer_account_id, referee_account_id, status)
  VALUES (t.a(referrer), t.a(referee), 'pending');
  SELECT FROM public.grant_pending_referral_tx(t.a(referrer), 200, t.a(referee), 'synthetic');
$$;
CREATE FUNCTION t.wait_for(what text, q text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  FOR i IN 1..600 LOOP
    PERFORM pg_stat_clear_snapshot();
    EXECUTE q INTO ok;
    IF ok THEN RETURN; END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  RAISE EXCEPTION 'gave up waiting for %', what;
END $$;
CREATE VIEW t.waits AS
  SELECT s.application_name AS waiter, b.application_name AS blocker
  FROM pg_stat_activity s
  JOIN LATERAL unnest(pg_blocking_pids(s.pid)) p ON true
  JOIN pg_stat_activity b ON b.pid = p;
SELECT t.refer(1, 2);
SELECT t.refer(1, 3);
UPDATE credit_wallets SET referral_credits = 200, total_credits = total_credits + 200 WHERE account_id = t.a(2);
INSERT INTO credit_transactions (account_id, type, bucket, amount, balance_after, related_account_id, description)
VALUES (t.a(2), 'referral_signup', 'referral', 200, 200, t.a(1), 'synthetic welcome bonus');
INSERT INTO credit_transactions (account_id, type, bucket, amount, balance_after, description)
SELECT t.a(100), 'ai_burn', 'monthly', -1, 1, 'synthetic' FROM generate_series(1, 20000);
