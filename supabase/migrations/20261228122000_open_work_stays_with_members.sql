-- ============================================================
-- Open to-dos, appointments and deals stay with people who are still
-- in the workspace.
--
-- Whoever a row is assigned to holds it, and with no assignee the
-- member who created it does: reminders, digests, calendars and deal
-- dates all read it that way. Both columns are cleared or handed over
-- when a login is deleted (119, 002, 20261227100200). Removing somebody
-- from the team does not delete their login, it moves their profile to
-- another account, so they kept holding the open work of the workspace
-- they had left and went on getting its reminders, with client names
-- and numbers, while nobody still there was reminded.
--
-- 1. keep_open_work_with_members() settles who holds an open row
--    whenever one is added, reassigned or reopened, whoever writes it.
--    An assignee outside the account is cleared, which gives the row
--    back to its creator. If the creator has left as well, it is
--    assigned to the owner of the account. A creator who has left is
--    not reminded about an appointment somebody else holds.
--
--    Only open rows: a completed to-do, a completed or cancelled
--    appointment and a won or lost deal keep the names of the people
--    who did the work. user_id never changes, because the team
--    leaderboard counts won deals by it.
--
-- 2. A trigger on profiles puts the open rows of the account being left
--    through that rule when the profile moves to another account.
--    updated_at stays: open deals are ordered by it. The
--    app.deleting_login setting is the switch update_updated_at_column()
--    reads for that (20261227100200); it is put back afterwards.
--
-- 3. The last block does the same for open rows that already name
--    somebody outside their account. It rewrites data, so this is not
--    additive: apply after the PR is merged into main. It replaces no
--    function.
-- ============================================================

CREATE OR REPLACE FUNCTION public.keep_open_work_with_members()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_creator_left BOOLEAN;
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

  NEW.assigned_to := NULL;

  IF v_creator_left THEN
    NEW.assigned_to := (
      SELECT CASE TG_TABLE_NAME WHEN 'deals' THEN p.id ELSE p.user_id END
      FROM accounts a
      JOIN profiles p ON p.user_id = a.owner_user_id AND p.account_id = a.id
      WHERE a.id = NEW.account_id
    );
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.keep_open_work_with_members() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.keep_open_work_with_members()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER keep_open_work_with_members
  BEFORE INSERT OR UPDATE OF user_id, assigned_to, completed ON public.todos
  FOR EACH ROW
  WHEN (NOT NEW.completed)
  EXECUTE FUNCTION public.keep_open_work_with_members();

CREATE OR REPLACE TRIGGER keep_open_work_with_members
  BEFORE INSERT OR UPDATE OF user_id, assigned_to, remind_creator, status
  ON public.appointments
  FOR EACH ROW
  WHEN (NEW.status = 'scheduled')
  EXECUTE FUNCTION public.keep_open_work_with_members();

CREATE OR REPLACE TRIGGER keep_open_work_with_members
  BEFORE INSERT OR UPDATE OF user_id, assigned_to, status ON public.deals
  FOR EACH ROW
  WHEN (COALESCE(NEW.status, 'open') NOT IN ('won', 'lost'))
  EXECUTE FUNCTION public.keep_open_work_with_members();

CREATE OR REPLACE FUNCTION public.hand_over_departed_member_work()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before TEXT := COALESCE(current_setting('app.deleting_login', true), '');
BEGIN
  PERFORM set_config('app.deleting_login', 'on', true);

  UPDATE todos
  SET assigned_to = assigned_to
  WHERE account_id = OLD.account_id
    AND NOT completed
    AND OLD.user_id IN (assigned_to, user_id);

  UPDATE appointments
  SET assigned_to = assigned_to
  WHERE account_id = OLD.account_id
    AND status = 'scheduled'
    AND OLD.user_id IN (assigned_to, user_id);

  UPDATE deals
  SET assigned_to = assigned_to
  WHERE account_id = OLD.account_id
    AND COALESCE(status, 'open') NOT IN ('won', 'lost')
    AND (assigned_to = OLD.id OR user_id = OLD.user_id);

  PERFORM set_config('app.deleting_login', v_before, true);

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.hand_over_departed_member_work() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.hand_over_departed_member_work()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER hand_over_departed_member_work
  AFTER UPDATE OF account_id ON public.profiles
  FOR EACH ROW
  WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION public.hand_over_departed_member_work();

DO $$
BEGIN
  PERFORM set_config('app.deleting_login', 'on', true);

  UPDATE todos t
  SET assigned_to = t.assigned_to
  WHERE NOT t.completed
    AND EXISTS (
      SELECT 1 FROM unnest(ARRAY[t.assigned_to, t.user_id]) named(id)
      WHERE named.id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM profiles p
          WHERE p.user_id = named.id AND p.account_id = t.account_id
        )
    );

  UPDATE appointments t
  SET assigned_to = t.assigned_to
  WHERE t.status = 'scheduled'
    AND EXISTS (
      SELECT 1 FROM unnest(ARRAY[t.assigned_to, t.user_id]) named(id)
      WHERE named.id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM profiles p
          WHERE p.user_id = named.id AND p.account_id = t.account_id
        )
    );

  UPDATE deals t
  SET assigned_to = t.assigned_to
  WHERE COALESCE(t.status, 'open') NOT IN ('won', 'lost')
    AND (
      NOT EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.user_id = t.user_id AND p.account_id = t.account_id
      )
      OR (
        t.assigned_to IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM profiles p
          WHERE p.id = t.assigned_to AND p.account_id = t.account_id
        )
      )
    );

  PERFORM set_config('app.deleting_login', '', true);
END;
$$;
