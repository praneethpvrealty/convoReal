-- ============================================================
-- A meeting or to-do may only be linked to contacts, properties and
-- liaisons of its own workspace.
--
-- RLS checks the account_id of the row being written, and the foreign keys
-- only check that the linked row exists, so a member who knew the id of
-- another workspace's contact, listing or liaison could link it. Reminders
-- are then sent to whoever is linked, and agendas show their details.
--
-- Only links a write adds are checked, so a row that already holds a bad
-- link can still be edited, moved or cancelled. A row that changes workspace
-- has every link checked. Ids with no row behind them are left to the
-- foreign keys.
--
-- Idempotent. Changes no stored rows.
-- ============================================================

CREATE OR REPLACE FUNCTION public.event_links_same_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- todos has no contact_ids or liaison_id, so those are read through JSON.
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB := '{}';
  v_kind TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id = OLD.account_id THEN
    v_old := to_jsonb(OLD);
  END IF;

  SELECT linked.kind INTO v_kind
  FROM (
    SELECT 'contact' AS kind, id, account_id FROM contacts
    WHERE id = NEW.contact_id
       OR id IN (
         SELECT value::uuid
         FROM jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(v_new -> 'contact_ids') = 'array'
                THEN v_new -> 'contact_ids' ELSE '[]' END
         )
       )
    UNION ALL
    SELECT 'property', id, account_id FROM properties
    WHERE id = NEW.property_id
    UNION ALL
    SELECT 'liaison', id, account_id FROM liaisons
    WHERE id = (v_new ->> 'liaison_id')::uuid
  ) linked
  WHERE linked.account_id IS DISTINCT FROM NEW.account_id
    AND v_old ->> (linked.kind || '_id') IS DISTINCT FROM linked.id::text
    AND NOT COALESCE(v_old -> 'contact_ids' ? linked.id::text, FALSE)
  LIMIT 1;

  IF v_kind IS NOT NULL THEN
    RAISE EXCEPTION 'The % is not in this workspace', v_kind
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.event_links_same_workspace()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS event_links_same_workspace ON public.appointments;
CREATE TRIGGER event_links_same_workspace
  BEFORE INSERT OR UPDATE OF account_id, contact_id, contact_ids, property_id, liaison_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.event_links_same_workspace();

DROP TRIGGER IF EXISTS event_links_same_workspace ON public.todos;
CREATE TRIGGER event_links_same_workspace
  BEFORE INSERT OR UPDATE OF account_id, contact_id, property_id ON public.todos
  FOR EACH ROW EXECUTE FUNCTION public.event_links_same_workspace();
