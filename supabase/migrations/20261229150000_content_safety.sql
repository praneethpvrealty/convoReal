-- Content reports, account and contact blocks, and the listing moderation hold (SAF-001 to SAF-005).
-- Additive: nothing already in production reads or writes these objects.

CREATE TABLE IF NOT EXISTS public.content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  target_type TEXT NOT NULL
    CHECK (target_type IN ('property', 'message', 'bid', 'requirement_share')),
  target_id UUID NOT NULL,
  reason TEXT NOT NULL
    CHECK (reason IN ('sexual', 'hate_or_harassment', 'threat_or_violence', 'scam_or_false', 'infringement', 'other')),
  details TEXT CHECK (char_length(details) <= 1000),
  content_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  author_account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  reporter_account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  reporter_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reporter_email TEXT CHECK (char_length(reporter_email) <= 254),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewing', 'actioned', 'dismissed')),
  resolution_note TEXT CHECK (char_length(resolution_note) <= 1000),
  handled_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS content_reports_status_idx
  ON public.content_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS content_reports_target_idx
  ON public.content_reports (target_type, target_id);

CREATE TABLE IF NOT EXISTS public.account_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  blocked_account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  owner_contact_id UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE NULLS NOT DISTINCT (account_id, blocked_account_id, owner_contact_id)
);

CREATE INDEX IF NOT EXISTS account_blocks_blocked_idx
  ON public.account_blocks (blocked_account_id);

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_reports FROM anon, authenticated;
REVOKE ALL ON public.account_blocks FROM anon, authenticated;

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON public.content_reports
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON public.account_blocks
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS moderation_hold_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS moderation_hold_reason TEXT,
  ADD COLUMN IF NOT EXISTS moderation_held_files TEXT[] NOT NULL DEFAULT '{}';

-- Files of a hidden listing wait here. No storage policy: only the service role reaches them.
INSERT INTO storage.buckets (id, name, public)
VALUES ('moderation-held', 'moderation-held', FALSE)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

CREATE INDEX IF NOT EXISTS contacts_blocked_idx
  ON public.contacts (account_id, id) WHERE blocked_at IS NOT NULL;

-- Places the hold and closes the listing's private links in one transaction. Runs as the caller.
CREATE OR REPLACE FUNCTION public.place_moderation_hold(p_property_id UUID, p_reason TEXT)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE properties
  SET moderation_hold_at = NOW(), moderation_hold_reason = p_reason, is_published = FALSE
  WHERE id = p_property_id;
  UPDATE property_share_grants
  SET revoked_at = NOW()
  WHERE property_id = p_property_id AND revoked_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.place_moderation_hold(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_moderation_hold(UUID, TEXT) TO service_role;
