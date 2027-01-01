-- ============================================================
-- A meeting or to-do may only be linked to contacts of its own workspace.
--
-- RLS checks the account_id of the row being written, and the foreign key
-- only checks that the contact exists, so a member who knew the id of
-- another workspace's contact could link it. Reminders are then sent to
-- whoever is linked.
--
-- Only contacts a write adds are checked, so a row that already holds a bad
-- link can still be edited, moved or cancelled. Ids with no contact behind
-- them are left to the foreign key.
--
-- Idempotent. Changes no stored rows.
-- ============================================================

CREATE OR REPLACE FUNCTION public.event_contacts_same_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- todos has no contact_ids column, so that is read through JSON.
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}' END;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM contacts c
    WHERE c.account_id IS DISTINCT FROM NEW.account_id
      AND c.id IN (
        SELECT NEW.contact_id
        UNION ALL
        SELECT value::uuid
        FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(v_new -> 'contact_ids') = 'array'
               THEN v_new -> 'contact_ids' ELSE '[]' END
        )
      )
      AND v_old ->> 'contact_id' IS DISTINCT FROM c.id::text
      AND NOT COALESCE(v_old -> 'contact_ids' ? c.id::text, FALSE)
  ) THEN
    RAISE EXCEPTION 'The contact is not in this workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.event_contacts_same_workspace()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS event_contacts_same_workspace ON public.appointments;
CREATE TRIGGER event_contacts_same_workspace
  BEFORE INSERT OR UPDATE OF contact_id, contact_ids ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.event_contacts_same_workspace();

DROP TRIGGER IF EXISTS event_contacts_same_workspace ON public.todos;
CREATE TRIGGER event_contacts_same_workspace
  BEFORE INSERT OR UPDATE OF contact_id ON public.todos
  FOR EACH ROW EXECUTE FUNCTION public.event_contacts_same_workspace();
