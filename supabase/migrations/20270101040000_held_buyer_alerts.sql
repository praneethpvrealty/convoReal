-- Additive. Apply before the code that writes to it is deployed.
--
-- Deal Mode alerts, listing status updates and bid outcomes had no queue,
-- so one raised outside the buyer alert hours had nowhere to wait.
-- due_at never changes once written: with the unique key it makes a
-- repeat of the same news in one night a single row.
CREATE TABLE IF NOT EXISTS public.held_buyer_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('deal_mode', 'listing_status', 'bid_outcome')),
  subject_id UUID NOT NULL,
  variant TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'skipped', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  claimed_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contact_id, kind, subject_id, variant, due_at)
);

CREATE INDEX IF NOT EXISTS idx_held_buyer_alerts_due
  ON public.held_buyer_alerts (account_id, due_at)
  WHERE status IN ('pending', 'sending');

ALTER TABLE public.held_buyer_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.held_buyer_alerts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.held_buyer_alerts TO service_role;

COMMENT ON TABLE public.held_buyer_alerts IS
  'Service-role queue for buyer alerts raised outside the sending hours. subject_id is the property, or the bid for bid_outcome.';
