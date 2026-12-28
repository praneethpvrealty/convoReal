-- ============================================================
-- 20261227063000_credit_tx_related_account_set_null.sql
-- Lets either side of a referral delete its workspace.
--
-- credit_transactions.related_account_id names the other account in a
-- referral. Its foreign key (migration 085) has no ON DELETE action,
-- so the surviving account's ledger row refuses the delete of the
-- accounts row, and DELETE /api/account/delete answers 500 after the
-- teammates have already been moved out. Same class of problem as
-- migration 240: the column is provenance, and losing it when that
-- account goes is the intended outcome. The survivor keeps the row,
-- its amount and its balance.
--
-- A foreign key's ON DELETE action cannot be altered in place, and the
-- Supabase connector holds any statement that would remove the old key
-- (handbook 7.2). So the old key stays and stops getting in the way:
--   1. its check moves to the end of the transaction;
--   2. a second key on the same column clears the reference as part of
--      the delete itself.
-- By the time the old key is checked nothing points at the deleted
-- account. The new key still checks every insert at once, so a ledger
-- row can no more name an account that does not exist than before.
--
-- The referrals row goes with either account (086), and only a referrals
-- row can release or void the referrer's pending sign-up reward. So when
-- the referee goes while its referral is still pending, a trigger voids
-- that reward first, with its own ledger line: the referral never passed
-- its activation window, and the credits would otherwise show as pending
-- for ever. The referrer's ledger gives the amount, and says whether
-- the reward was already released, which the status can lag behind.
-- Spendable credits never move.
-- ============================================================

ALTER TABLE public.credit_transactions
  ALTER CONSTRAINT credit_transactions_related_account_id_fkey
  DEFERRABLE INITIALLY DEFERRED;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'credit_transactions_related_account_set_null_fkey'
      AND conrelid = 'public.credit_transactions'::regclass
  ) THEN
    ALTER TABLE public.credit_transactions
      ADD CONSTRAINT credit_transactions_related_account_set_null_fkey
      FOREIGN KEY (related_account_id) REFERENCES public.accounts(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.void_pending_referral_of_deleted_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_referrer UUID;
  v_pending INT;
BEGIN
  SELECT r.referrer_account_id INTO v_referrer
  FROM referrals r
  JOIN accounts a ON a.id = r.referrer_account_id
  JOIN credit_wallets w ON w.account_id = r.referrer_account_id
  WHERE r.referee_account_id = OLD.id
    AND r.status = 'pending'
  FOR UPDATE OF r;

  IF FOUND THEN
    SELECT COALESCE(SUM(t.amount), 0) INTO v_pending
    FROM credit_transactions t
    WHERE t.account_id = v_referrer
      AND t.related_account_id = OLD.id
      AND t.bucket = 'pending_referral';

    IF v_pending > 0 AND NOT EXISTS (
      SELECT 1
      FROM credit_transactions p
      WHERE p.account_id = v_referrer
        AND p.related_account_id = OLD.id
        AND p.type = 'referral_signup'
        AND p.bucket = 'referral'
    ) THEN
      PERFORM void_pending_referral_tx(
        v_referrer, v_pending, NULL, 'the referred workspace was deleted'
      );
    END IF;
  END IF;

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.void_pending_referral_of_deleted_account() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER void_pending_referral_before_account_delete
  BEFORE DELETE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.void_pending_referral_of_deleted_account();
