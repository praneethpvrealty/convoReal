-- ============================================================
-- An appointment whose assignee has left reminds the person who gets it.
--
-- keep_open_work_with_members() (20261228122000) gives an open row back
-- to its creator when the assignee is no longer in the workspace. A
-- creator who had turned their own reminders off (remind_creator)
-- because somebody else was running the appointment stayed switched
-- off, so nobody was reminded of it.
--
-- The switch now goes back on when an appointment passes to its creator
-- because somebody left:
--   - the assignee is outside the account;
--   - the assignee's login was deleted, so its foreign key has just
--     cleared assigned_to;
--   - the creator's login was deleted, so 20261227100200 has just made
--     the account owner the creator of an unassigned appointment.
-- A member who takes the assignee off by hand, or turns the switch off
-- afterwards, keeps their choice.
--
-- The rest of the function behaves as it did. It replaces a live function,
-- so this is not additive: apply after the PR is merged into main. No
-- repair: no scheduled appointment had the switch off on 28 December
-- 2026.
-- ============================================================

CREATE OR REPLACE FUNCTION public.keep_open_work_with_members()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_creator_left BOOLEAN;
  v_passed_on BOOLEAN;
BEGIN
  -- FOR SHARE: a write waits for a removal that is under way, and a
  -- removal for the write, so neither can miss the other.
  PERFORM 1 FROM profiles p
  WHERE p.user_id = NEW.user_id
    AND p.account_id = NEW.account_id
  FOR SHARE;
  v_creator_left := NOT FOUND;

  IF TG_TABLE_NAME = 'appointments' AND v_creator_left THEN
    NEW.remind_creator := FALSE;
  END IF;

  -- deals.assigned_to holds profiles.id, the other two the login's id.
  PERFORM 1 FROM profiles p
  WHERE p.account_id = NEW.account_id
    AND NEW.assigned_to =
      CASE TG_TABLE_NAME WHEN 'deals' THEN p.id ELSE p.user_id END
  FOR SHARE;
  IF FOUND THEN
    RETURN NEW;
  END IF;

  IF v_creator_left THEN
    NEW.assigned_to := (
      SELECT CASE TG_TABLE_NAME WHEN 'deals' THEN p.id ELSE p.user_id END
      FROM accounts a
      JOIN profiles p ON p.user_id = a.owner_user_id AND p.account_id = a.id
      WHERE a.id = NEW.account_id
    );
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'appointments' THEN
    v_passed_on := NEW.assigned_to IS NOT NULL
      OR NEW.user_id <> OLD.user_id
      OR (
        OLD.assigned_to IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM auth.users u WHERE u.id = OLD.assigned_to
        )
      );
    IF v_passed_on THEN
      NEW.remind_creator := TRUE;
    END IF;
  END IF;

  NEW.assigned_to := NULL;

  RETURN NEW;
END;
$$;
