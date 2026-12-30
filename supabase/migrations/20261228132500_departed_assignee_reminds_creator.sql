-- ============================================================
-- An appointment whose assignee leaves the workspace still reminds
-- somebody.
--
-- keep_open_work_with_members() (20261228122000) gives an appointment
-- back to its creator when the person it was assigned to has left. A
-- creator who had booked it for a teammate and turned their own
-- reminder off kept it off, so nobody was reminded of it at all.
--
-- The rule now turns the creator's reminder on when it takes away an
-- assignee who has left. It does the same when the assignee's login is
-- deleted and the foreign key clears the column; the profile can still
-- be there at that moment, so the login is what it looks for. And it
-- does it when an unassigned appointment passes to the account owner
-- because its creator's login is deleted (hand_over_workspace_rows,
-- 20261227100200): the owner never turned the reminder off. A creator
-- can turn the reminder off again afterwards, and one who turned it off
-- on an appointment of their own, or whose teammate was unassigned by
-- hand, keeps it off.
--
-- Not additive: it replaces a live function, so apply after the PR is
-- merged into main. It changes no rows. To undo it, run the function
-- from 20261228122000 again.
-- ============================================================

CREATE OR REPLACE FUNCTION public.keep_open_work_with_members()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_creator_left BOOLEAN;
  v_holder_left BOOLEAN;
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

  v_holder_left := NEW.assigned_to IS NOT NULL;
  NEW.assigned_to := NULL;

  IF v_creator_left THEN
    NEW.assigned_to := (
      SELECT CASE TG_TABLE_NAME WHEN 'deals' THEN p.id ELSE p.user_id END
      FROM accounts a
      JOIN profiles p ON p.user_id = a.owner_user_id AND p.account_id = a.id
      WHERE a.id = NEW.account_id
    );
  ELSIF TG_TABLE_NAME = 'appointments' THEN
    IF TG_OP = 'UPDATE' AND NOT v_holder_left THEN
      v_holder_left := NEW.user_id <> OLD.user_id
        OR (
          OLD.assigned_to IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM auth.users u WHERE u.id = OLD.assigned_to
          )
        );
    END IF;
    IF v_holder_left THEN
      NEW.remind_creator := TRUE;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.keep_open_work_with_members() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.keep_open_work_with_members()
  FROM PUBLIC, anon, authenticated;
