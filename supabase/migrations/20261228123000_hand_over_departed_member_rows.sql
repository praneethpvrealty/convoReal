-- ============================================================
-- A person who leaves a workspace leaves its WhatsApp connection,
-- flows and automations to its owner.
--
-- Deleting a login hands the workspace's rows to the account owner
-- (hand_over_workspace_rows, 20261227100200) and lets SET NULL keys
-- clear the rest. Removing somebody from the team does not delete their
-- login, it moves their profile to another account, so these columns
-- kept naming them and the alerts read from them kept going to a person
-- who had left, with client names and numbers in them.
--
-- A trigger on profiles now does the same for a move, per column:
--
--   whatsapp_config.user_id   to the owner. The last fallback recipient
--                             of most agent alerts.
--   property_portal_listings
--     .user_id                cleared. The expiry reminder falls back to
--                             the owner.
--   flows.user_id,
--   automations.user_id       to the owner. New runs, deals and handoffs
--                             take the author's id.
--   flow_runs.user_id         to the owner while the run is active. A
--                             finished run is a record.
--
-- Not here: to-dos, appointments and deals, which have their own rule
-- in 20261228122000.
--
-- updated_at stays, as it does when a login is deleted. The
-- app.deleting_login setting is the switch update_updated_at_column()
-- reads for that; it is put back afterwards. property_portal_listings
-- has its own trigger, and nothing reads that date as activity.
--
-- The last block repairs rows that already name somebody outside their
-- account. It rewrites data, so this is not additive: apply after the
-- PR is merged into main. It replaces no function, and the code works
-- before and after it.
-- ============================================================

CREATE OR REPLACE FUNCTION public.hand_over_departed_member(
  p_account_id UUID,
  p_user_id UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before TEXT := COALESCE(current_setting('app.deleting_login', true), '');
  v_owner UUID;
BEGIN
  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = p_account_id;
  IF v_owner IS NULL OR v_owner = p_user_id THEN
    RETURN;
  END IF;

  PERFORM set_config('app.deleting_login', 'on', true);

  UPDATE whatsapp_config
  SET user_id = v_owner
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE property_portal_listings
  SET user_id = NULL
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE flows
  SET user_id = v_owner
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE automations
  SET user_id = v_owner
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE flow_runs
  SET user_id = v_owner
  WHERE account_id = p_account_id
    AND user_id = p_user_id
    AND status = 'active';

  PERFORM set_config('app.deleting_login', v_before, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.hand_over_departed_member_rows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM hand_over_departed_member(OLD.account_id, OLD.user_id);
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.hand_over_departed_member(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.hand_over_departed_member_rows() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.hand_over_departed_member(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hand_over_departed_member_rows()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER hand_over_departed_member_rows
  AFTER UPDATE OF account_id ON public.profiles
  FOR EACH ROW
  WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION public.hand_over_departed_member_rows();

DO $$
DECLARE
  v_row RECORD;
BEGIN
  FOR v_row IN
    SELECT named.account_id, named.user_id
    FROM (
      SELECT account_id, user_id FROM whatsapp_config
      UNION SELECT account_id, user_id FROM property_portal_listings
      UNION SELECT account_id, user_id FROM flows
      UNION SELECT account_id, user_id FROM automations
      UNION SELECT account_id, user_id FROM flow_runs
        WHERE status = 'active'
    ) named
    WHERE named.user_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.user_id = named.user_id
          AND p.account_id = named.account_id
      )
  LOOP
    PERFORM hand_over_departed_member(v_row.account_id, v_row.user_id);
  END LOOP;
END;
$$;
