-- ============================================================
-- 20261228105000_deal_guards_allow_workspace_delete.sql
-- Lets a workspace be deleted whatever order its cascades fire in.
--
-- Four guards refuse to delete a deal's kept records and make one
-- exception, for a deal that is already gone: timeline events,
-- published updates, approved / executed / superseded documents and
-- paid co-broker payouts. Each of those tables also cascades straight
-- from accounts, and Postgres fires the cascades of one row in the
-- order the keys were created. A database built from these migrations
-- deletes deals first. One restored from pg_dump creates the keys in
-- table-name order, so the records go before deals, the deal is still
-- there, and the whole workspace delete is refused.
--
-- Each guard now also lets the row go when its accounts row is gone,
-- which is true only inside the delete of that workspace. The other
-- refusals, and the cascade from a deleted deal, are as they were.
--
-- SECURITY DEFINER so the answer never depends on whether the caller
-- can see the deal or the accounts row through RLS.
--
-- Three of the four are built on 20261227100200, which lets a deleted
-- author be cleared from these records. That is safe only with the
-- trigger the same file puts on auth.users, which hands a person's
-- deals to the workspace owner and keeps the login of a workspace
-- owner. Without it, deleting a login would take the records along, so
-- this file refuses to run first.
--
-- Not additive: it replaces four live functions. The triggers stay
-- attached. Safe to run more than once.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'auth.users'::regclass
      AND tgname = 'hand_over_workspace_rows'
  ) THEN
    RAISE EXCEPTION 'Apply 20261227100200_login_delete_keeps_workspace_rows.sql first';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.deal_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.actor_id IS NOT NULL AND NEW.actor_id IS NULL
       AND to_jsonb(NEW) - 'actor_id' = to_jsonb(OLD) - 'actor_id'
       AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.actor_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'deal_events are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Only a cascade may pass, from the deal or from the whole workspace:
  -- by the time it reaches this row the parent is already gone.
  IF EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id)
     AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
    RAISE EXCEPTION 'deal_events are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.deal_updates_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.published_by IS NOT NULL AND NEW.published_by IS NULL
       AND to_jsonb(NEW) - 'published_by' = to_jsonb(OLD) - 'published_by'
       AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.published_by) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'deal_updates are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id)
     AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
    RAISE EXCEPTION 'deal_updates are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_deal_document_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rank_from INTEGER;
  rank_to INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id)
       OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
      RETURN OLD;
    END IF;
    IF OLD.superseded_by IS NOT NULL
       OR OLD.status IN ('approved', 'executed') THEN
      RAISE EXCEPTION 'An approved, executed or superseded document is superseded, not deleted'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;

  -- The profile that uploaded it is gone: ON DELETE SET NULL, nothing else.
  IF OLD.uploaded_by IS NOT NULL AND NEW.uploaded_by IS NULL
     AND to_jsonb(NEW) - 'uploaded_by' = to_jsonb(OLD) - 'uploaded_by'
     AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = OLD.uploaded_by) THEN
    RETURN NEW;
  END IF;

  IF OLD.superseded_by IS NOT NULL THEN
    RAISE EXCEPTION 'A superseded document cannot change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    rank_from := CASE OLD.status
      WHEN 'draft' THEN 1 WHEN 'reviewed' THEN 2
      WHEN 'approved' THEN 3 WHEN 'executed' THEN 4 ELSE 0 END;
    rank_to := CASE NEW.status
      WHEN 'draft' THEN 1 WHEN 'reviewed' THEN 2
      WHEN 'approved' THEN 3 WHEN 'executed' THEN 4 ELSE 0 END;
    IF rank_to <= rank_from THEN
      RAISE EXCEPTION 'Document status only moves forward'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  IF NEW.superseded_by IS NOT NULL AND NEW.superseded_by = NEW.id THEN
    RAISE EXCEPTION 'A document cannot supersede itself'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.deal_co_broker_payouts_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.paid_at IS NOT NULL OR COALESCE(OLD.paid_amount, 0) > 0)
       AND EXISTS (SELECT 1 FROM deals d WHERE d.id = OLD.deal_id)
       AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
      RAISE EXCEPTION 'A payout that has been paid cannot be removed'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE'
     AND (NEW.deal_id IS DISTINCT FROM OLD.deal_id
          OR NEW.account_id IS DISTINCT FROM OLD.account_id) THEN
    RAISE EXCEPTION 'A payout stays on its deal. Remove it and add it to the other deal instead'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'UPDATE'
     AND (OLD.paid_at IS NOT NULL OR COALESCE(OLD.paid_amount, 0) > 0)
     AND NEW.paid_at IS NULL AND COALESCE(NEW.paid_amount, 0) = 0 THEN
    RAISE EXCEPTION 'A paid payout cannot be marked unpaid. Correct the amount or date instead'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('deal_co_broker_payouts:' || NEW.deal_id::text, 0));
    SELECT COUNT(*) INTO existing
    FROM deal_co_broker_payouts p
    WHERE p.deal_id = NEW.deal_id;
    IF existing >= 20 THEN
      RAISE EXCEPTION 'A deal holds at most 20 co-broker payouts'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM deals d
    WHERE d.id = NEW.deal_id AND d.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'The payout and its deal belong to different accounts'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.stakeholder_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.stakeholder_id IS DISTINCT FROM OLD.stakeholder_id)
     AND NOT EXISTS (
    SELECT 1 FROM deal_stakeholders s
    WHERE s.id = NEW.stakeholder_id AND s.deal_id = NEW.deal_id
      AND s.role = 'broker'
  ) THEN
    RAISE EXCEPTION 'That stakeholder is not a broker on this deal'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.deal_events_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deal_updates_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_deal_document_lifecycle() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deal_co_broker_payouts_guard() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.deal_events IS
  'Immutable Transaction Workspace timeline. SELECT/INSERT only; UPDATE and DELETE are refused by trigger except the cascade from a deleted deal or workspace.';
COMMENT ON TABLE public.deal_updates IS
  'Published Transaction Workspace updates. A durable snapshot: SELECT/INSERT only, UPDATE and DELETE refused by trigger except the cascade from a deleted deal or workspace. A correction is a new row naming supersedes_update_id.';
