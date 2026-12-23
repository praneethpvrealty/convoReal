-- When a buyer sent a bare STOP and was asked whether they meant one
-- listing or every message. Automated sends are held while it is set;
-- the buyer's next message clears it.
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS stop_asked_at TIMESTAMPTZ;
