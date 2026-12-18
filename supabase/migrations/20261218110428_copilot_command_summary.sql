-- ============================================================
-- Helper command and voice rollups for the super-admin Demand tab.
--
-- copilot_command_summary: per command type, platform and voice/typed,
-- how many instructions arrived (one reservation row each, where
-- id = group_id, however many cards it produced), how many cards were
-- shown, and what happened to them (confirmed, cancelled, undone, open).
-- copilot_voice_summary: spoken instructions per language and clarity.
--
-- Aggregated in SQL so the route never pages raw rows; service-role
-- only, like copilot_usage_summary(). Purely additive and idempotent.
-- ============================================================

CREATE OR REPLACE FUNCTION public.copilot_command_summary(p_since TIMESTAMPTZ)
RETURNS TABLE(
  command_type TEXT,
  platform TEXT,
  via_voice BOOLEAN,
  requests BIGINT,
  metered BIGINT,
  cards BIGINT,
  confirmed BIGINT,
  cancelled BIGINT,
  undone BIGINT,
  open BIGINT,
  users BIGINT,
  accounts BIGINT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    c.command_type,
    c.platform,
    c.via_voice,
    count(*) FILTER (WHERE c.id = c.group_id) AS requests,
    count(*) FILTER (WHERE c.metered) AS metered,
    count(*) FILTER (WHERE c.status <> 'empty') AS cards,
    count(*) FILTER (WHERE c.status = 'confirmed') AS confirmed,
    count(*) FILTER (WHERE c.status = 'cancelled') AS cancelled,
    count(*) FILTER (WHERE c.undone_at IS NOT NULL) AS undone,
    count(*) FILTER (WHERE c.status IN ('proposed', 'confirming')) AS open,
    count(DISTINCT c.user_id) AS users,
    count(DISTINCT c.account_id) AS accounts
  FROM public.copilot_commands c
  WHERE c.created_at >= p_since
  GROUP BY c.command_type, c.platform, c.via_voice
  ORDER BY c.command_type, c.platform, c.via_voice;
$$;

REVOKE ALL ON FUNCTION public.copilot_command_summary(TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.copilot_command_summary(TIMESTAMPTZ) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copilot_command_summary(TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.copilot_voice_summary(p_since TIMESTAMPTZ)
RETURNS TABLE(
  language TEXT,
  platform TEXT,
  clarity TEXT,
  transcripts BIGINT,
  auto_sent BIGINT,
  users BIGINT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    v.language,
    v.platform,
    v.clarity,
    count(*) AS transcripts,
    count(*) FILTER (WHERE v.auto_send) AS auto_sent,
    count(DISTINCT v.user_id) AS users
  FROM public.copilot_voice_transcripts v
  WHERE v.created_at >= p_since
  GROUP BY v.language, v.platform, v.clarity
  ORDER BY v.language, v.platform, v.clarity;
$$;

REVOKE ALL ON FUNCTION public.copilot_voice_summary(TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.copilot_voice_summary(TIMESTAMPTZ) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copilot_voice_summary(TIMESTAMPTZ) TO service_role;
