-- ============================================================
-- 20261227070500_tranche_guard_allows_account_delete.sql
-- Lets a workspace that has recorded client payments be deleted.
--
-- deal_payment_tranches_guard (20260924150100) refuses to remove a
-- tranche with money received, whoever asks. Deleting the accounts row
-- takes its tranches with it, so the refusal also stopped
-- DELETE /api/account/delete and the platform-admin organisation
-- delete, the first of them after the teammates had been moved out.
--
-- A received tranche may now go only when its workspace is already
-- gone, which is true only inside the delete of that accounts row.
-- While the workspace exists nothing changes: removing the tranche,
-- its deal, its pipeline or the login that created the deal is still
-- refused.
--
-- The test is the account and not the deal, unlike the guards on
-- co-broker payouts, documents and events. deals.user_id goes with the
-- login that created the deal, so testing the deal would let one
-- teammate's own account deletion erase payments that belong to a
-- workspace still in use.
--
-- SECURITY DEFINER so the answer never depends on whether the caller
-- can see the accounts row through RLS. The insert limit is unchanged.
-- ============================================================

CREATE OR REPLACE FUNCTION public.deal_payment_tranches_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.received_at IS NOT NULL OR COALESCE(OLD.received_amount, 0) > 0)
       AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
      RAISE EXCEPTION 'A tranche with money received cannot be removed'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT COUNT(*) INTO existing
    FROM deal_payment_tranches t
    WHERE t.deal_id = NEW.deal_id;
    IF existing >= 40 THEN
      RAISE EXCEPTION 'A schedule holds at most 40 tranches'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.deal_payment_tranches_guard() FROM PUBLIC, anon, authenticated;
