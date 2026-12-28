-- ============================================================
-- A person who leaves a workspace leaves their work in it to its owner.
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
--   appointments.user_id,
--   todos.user_id             to the owner.
--   appointments.assigned_to,
--   todos.assigned_to         cleared. Every reader takes the creator
--                             when nobody is assigned, and that is now a
--                             member: the owner if they created it too.
--   appointments
--     .remind_creator         on for an event the departed person was to
--                             attend, so somebody is reminded of it. Off
--                             for one they created for a teammate, so the
--                             owner does not get every teammate's
--                             reminders; the teammate still gets them.
--   property_portal_listings
--     .user_id                cleared. The expiry reminder falls back to
--                             the owner.
--   deals.assigned_to         cleared. It references profiles(id), which
--                             a move keeps.
--   deals.user_id             to the owner, except a won deal: the team
--                             report credits the sale to this person.
--   flows.user_id,
--   automations.user_id       to the owner. New runs, deals and handoffs
--                             take the author's id.
--   flow_runs.user_id         to the owner while the run is active. A
--                             finished run is a record.
--
-- Left alone, because no alert is read from them: deal milestones'
-- owner_id, finished runs, logs, notes and who created a contact.
--
-- updated_at stays: closed deals are reported by it and the calendar
-- feed gives it as the date an event was edited. app.deleting_login is
-- the switch update_updated_at_column() reads for that; it is put back
-- afterwards. property_portal_listings has its own trigger, and nothing
-- reads that date as activity.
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

  UPDATE appointments
  SET remind_creator =
        COALESCE(assigned_to, p_user_id) IN (p_user_id, v_owner),
      user_id = v_owner,
      assigned_to = NULLIF(assigned_to, p_user_id)
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE appointments
  SET remind_creator = true,
      assigned_to = NULL
  WHERE account_id = p_account_id AND assigned_to = p_user_id;

  UPDATE todos
  SET user_id = v_owner
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE todos
  SET assigned_to = NULL
  WHERE account_id = p_account_id AND assigned_to = p_user_id;

  UPDATE property_portal_listings
  SET user_id = NULL
  WHERE account_id = p_account_id AND user_id = p_user_id;

  UPDATE deals
  SET assigned_to = NULL
  WHERE account_id = p_account_id
    AND assigned_to IN (SELECT id FROM profiles WHERE user_id = p_user_id);

  UPDATE deals
  SET user_id = v_owner
  WHERE account_id = p_account_id
    AND user_id = p_user_id
    AND status IS DISTINCT FROM 'won';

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
      UNION SELECT account_id, user_id FROM appointments
      UNION SELECT account_id, assigned_to FROM appointments
      UNION SELECT account_id, user_id FROM todos
      UNION SELECT account_id, assigned_to FROM todos
      UNION SELECT account_id, user_id FROM property_portal_listings
      UNION SELECT account_id, user_id FROM deals
        WHERE status IS DISTINCT FROM 'won'
      UNION SELECT d.account_id, p.user_id
        FROM deals d JOIN profiles p ON p.id = d.assigned_to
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
