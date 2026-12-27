-- ============================================================
-- reserve_copilot_command — take one Helper command from an
-- account's monthly allowance, atomically.
--
-- The allowance was checked with a count and counted with a later
-- insert, so two members sending at the same moment with one
-- command left could both pass the check. This function serialises
-- reservations per account with a transaction-scoped advisory lock,
-- counts the metered rows since p_since, and either inserts the
-- metered reservation row or refuses.
--
-- The reservation row starts as status 'empty'. The caller turns it
-- into the first proposal once the instruction is read, or clears
-- metered when the read failed or found nothing.
--
-- Called only by service-role code with the account taken from the
-- authenticated caller; no client role may execute it.
--
-- Purely additive: the function does not exist before this file.
-- ============================================================

CREATE OR REPLACE FUNCTION public.reserve_copilot_command(
  p_account_id UUID,
  p_user_id UUID,
  p_command_type TEXT,
  p_platform TEXT,
  p_via_voice BOOLEAN,
  p_limit INTEGER,
  p_since TIMESTAMPTZ
)
RETURNS TABLE (reservation_id UUID, used INTEGER)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_used INTEGER;
  v_id UUID := gen_random_uuid();
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('copilot_commands:' || p_account_id::text, 0)
  );

  SELECT count(*)::INTEGER INTO v_used
  FROM public.copilot_commands c
  WHERE c.account_id = p_account_id
    AND c.metered
    AND c.created_at >= p_since;

  IF v_used >= p_limit THEN
    RETURN QUERY SELECT NULL::UUID, v_used;
    RETURN;
  END IF;

  INSERT INTO public.copilot_commands (
    id, account_id, user_id, group_id, metered,
    command_type, platform, via_voice, status
  ) VALUES (
    v_id, p_account_id, p_user_id, v_id, TRUE,
    p_command_type, p_platform, p_via_voice, 'empty'
  );

  RETURN QUERY SELECT v_id, v_used + 1;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_copilot_command(
  UUID, UUID, TEXT, TEXT, BOOLEAN, INTEGER, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_copilot_command(
  UUID, UUID, TEXT, TEXT, BOOLEAN, INTEGER, TIMESTAMPTZ
) TO service_role;
