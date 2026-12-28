-- ============================================================
-- A person who leaves a workspace leaves its contacts unassigned.
--
-- contacts.assigned_agent_id references profiles(user_id) ON DELETE
-- SET NULL (082), which clears it when a login is deleted. Removing
-- somebody from the team does not delete their profile, it moves it to
-- another account, so their contacts kept naming them. contacts_select
-- and contacts_update show a leader a contact outside their team only
-- when nobody holds it, so those contacts were left to managers and
-- coordinators, and alerts about them went to the person who had left.
--
-- A trigger on profiles clears the agent when the profile moves to
-- another account, as 20261228093500 does for conversations. The team
-- stays, as it does when the login is deleted.
--
-- The last statement repairs contacts that already name somebody
-- outside their account. It rewrites data, so this is not additive:
-- apply after the PR is merged into main. It replaces no function.
-- ============================================================

CREATE OR REPLACE FUNCTION public.unassign_departed_agent_contacts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE contacts
  SET assigned_agent_id = NULL
  WHERE account_id = OLD.account_id
    AND assigned_agent_id = OLD.user_id;

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.unassign_departed_agent_contacts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.unassign_departed_agent_contacts()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER unassign_departed_agent_contacts
  AFTER UPDATE OF account_id ON public.profiles
  FOR EACH ROW
  WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION public.unassign_departed_agent_contacts();

UPDATE contacts c
SET assigned_agent_id = NULL
WHERE c.assigned_agent_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.user_id = c.assigned_agent_id
      AND p.account_id = c.account_id
  );
