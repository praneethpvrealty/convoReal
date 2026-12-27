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
