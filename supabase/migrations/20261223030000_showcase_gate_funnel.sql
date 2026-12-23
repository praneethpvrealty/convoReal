CREATE TABLE IF NOT EXISTS showcase_gate_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_key TEXT NOT NULL,
  property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  surface TEXT NOT NULL CHECK (surface IN ('viewing', 'share')),
  step TEXT NOT NULL CHECK (step IN ('shown', 'started', 'submitted')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (account_id, session_key, surface, step)
);

CREATE INDEX IF NOT EXISTS idx_showcase_gate_events_account_seen
  ON showcase_gate_events (account_id, updated_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.showcase_gate_events'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at BEFORE UPDATE ON showcase_gate_events
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

ALTER TABLE showcase_gate_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'showcase_gate_events'
      AND policyname = 'showcase_gate_events_select'
  ) THEN
    CREATE POLICY showcase_gate_events_select ON showcase_gate_events
      FOR SELECT TO authenticated
      USING (account_id IN (SELECT public.member_account_ids()));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pulse_gate_funnel(
  p_account_id UUID,
  p_since TIMESTAMPTZ
)
RETURNS TABLE (
  surface TEXT,
  shown BIGINT,
  started BIGINT,
  submitted BIGINT,
  abandoned BIGINT,
  untouched BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH sessions AS (
    SELECT
      e.surface,
      e.session_key,
      bool_or(e.step = 'shown') AS was_shown,
      bool_or(e.step = 'started') AS has_started,
      bool_or(e.step = 'submitted') AS has_submitted
    FROM showcase_gate_events e
    WHERE e.account_id = p_account_id
      AND e.updated_at >= p_since
      AND is_account_member(p_account_id)
    GROUP BY e.surface, e.session_key
  )
  SELECT
    s.surface,
    count(*) FILTER (WHERE s.was_shown OR s.has_started OR s.has_submitted),
    count(*) FILTER (WHERE s.has_started OR s.has_submitted),
    count(*) FILTER (WHERE s.has_submitted),
    count(*) FILTER (WHERE s.has_started AND NOT s.has_submitted),
    count(*) FILTER (WHERE NOT s.has_started AND NOT s.has_submitted)
  FROM sessions s
  GROUP BY s.surface;
$$;

REVOKE ALL ON FUNCTION public.pulse_gate_funnel(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pulse_gate_funnel(UUID, TIMESTAMPTZ) TO authenticated;
