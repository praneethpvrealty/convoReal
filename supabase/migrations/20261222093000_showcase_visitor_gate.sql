ALTER TABLE public.showcase_settings
  ADD COLUMN IF NOT EXISTS visitor_gate_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.showcase_settings.visitor_gate_enabled IS
  'When true, a showcase visitor who arrived on no shared link (search or direct) and has not identified themselves is asked for a name and WhatsApp number before opening a second listing.';
