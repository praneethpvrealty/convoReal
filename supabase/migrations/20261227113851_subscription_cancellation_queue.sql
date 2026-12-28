-- ============================================================
-- subscription_cancellation_queue
--
-- Deleting a workspace has to cancel its Razorpay subscriptions, and
-- a cancelled one cannot be restarted. The app used to cancel first,
-- because the ids go with the workspace's rows. When the database then
-- refused the delete (a referral ledger row in another workspace, a
-- client payment marked received), the workspace stayed and its
-- subscription was gone.
--
-- Now the delete itself writes the ids here, in its own transaction,
-- and the app cancels after the commit. A refused delete rolls this
-- back with everything else and cancels nothing. A committed one can
-- no longer lose an id: /api/cron/subscription-cancellations retries
-- until Razorpay reports the subscription ended.
--
-- The trigger is BEFORE DELETE because the cascade has already removed
-- the subscription rows by the time an AFTER trigger runs. It holds the
-- lock on the accounts row, so a checkout being recorded at the same
-- moment either commits first and is read here, or is refused by its
-- own foreign key.
--
-- account_id is deliberately not a foreign key: the row must outlive
-- the workspace, as in account_lifecycle_log. A row holds the two ids,
-- the date a plan was already due to end and the state of the retries,
-- and names nobody. It is deleted once Razorpay reports the
-- subscription ended, and not before. Service role only.
--
-- Additive: a new table, two new functions and a new trigger. Apply it
-- before the app version that uses it: until it exists that version
-- refuses to delete a workspace rather than lose the ids. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.subscription_cancellations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL,
  razorpay_subscription_id TEXT NOT NULL UNIQUE,
  -- Set for a plan its owner had already cancelled: when it is due to end.
  ends_at TIMESTAMPTZ,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  -- Still able to charge after several attempts. Fails every cron run.
  stuck BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscription_cancellations_next_attempt
  ON public.subscription_cancellations (next_attempt_at);

ALTER TABLE public.subscription_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subscription_cancellations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.subscription_cancellations TO service_role;

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON public.subscription_cancellations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- The plan's own subscription and every checkout the workspace opened:
-- an upgrade through a new checkout replaces the id on the plan, and an
-- unpaid checkout can still be paid from its link. A plan activated
-- without Razorpay keys carries a sub_mock_ placeholder. A plan is
-- ending only if it was cancelled in the period it is in: a renewal
-- moves the period on and leaves the old canceled_at behind, and an
-- admin plan override sets the status back to active.
CREATE OR REPLACE FUNCTION public.workspace_razorpay_subscriptions(p_account_id UUID)
RETURNS TABLE (razorpay_subscription_id TEXT, ends_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT found.id, max(found.ends_at)
  FROM (
    SELECT
      s.razorpay_subscription_id AS id,
      CASE
        WHEN s.canceled_at >= s.current_period_start THEN s.current_period_end
      END AS ends_at
    FROM subscriptions s
    WHERE s.account_id = p_account_id
    UNION ALL
    SELECT e.razorpay_event_id, NULL
    FROM subscription_events e
    WHERE e.account_id = p_account_id
      AND e.event_type = 'subscription_created'
  ) found
  WHERE found.id <> '' AND found.id NOT LIKE 'sub\_mock\_%'
  GROUP BY found.id;
$$;

REVOKE ALL ON FUNCTION public.workspace_razorpay_subscriptions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_razorpay_subscriptions(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.queue_subscription_cancellations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO subscription_cancellations
    (account_id, razorpay_subscription_id, ends_at)
  SELECT OLD.id, w.razorpay_subscription_id, w.ends_at
  FROM workspace_razorpay_subscriptions(OLD.id) w
  ON CONFLICT (razorpay_subscription_id) DO NOTHING;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_subscription_cancellations() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER queue_subscription_cancellations_before_delete
  BEFORE DELETE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.queue_subscription_cancellations();
