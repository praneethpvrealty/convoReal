-- ============================================================
-- A person who leaves a workspace leaves its conversations unassigned.
--
-- conversations.assigned_agent_id has no foreign key. When an agent's
-- login was deleted, or remove_account_member() moved them to an
-- account of their own, their conversations kept naming them.
-- conversations_select and conversations_update show a leader a
-- conversation outside their team only when nobody holds it, so those
-- threads were left to managers and coordinators, no new message sent
-- them through routing again, and alerts about them went to the person
-- who had left.
--
-- A trigger on profiles clears the agent when the profile moves to
-- another account or is deleted. profiles.account_id is what decides
-- membership and the profile is deleted with the login, so this covers
-- every way of leaving. A foreign key would cover only the deletion.
--
-- The team stays, as it does on contacts: a conversation held by a team
-- goes to that team's queue, where its leader already sees it, and is
-- not opened to the leaders of other teams.
--
-- The last statement repairs conversations that already name somebody
-- outside their account. It rewrites data, so this is not additive:
-- apply after the PR is merged into main. It replaces no function.
-- ============================================================

CREATE OR REPLACE FUNCTION public.unassign_departed_agent_conversations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN
    RETURN NULL;
  END IF;

  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = OLD.account_id
    AND assigned_agent_id = OLD.user_id;

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.unassign_departed_agent_conversations() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.unassign_departed_agent_conversations()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER unassign_departed_agent_conversations
  AFTER UPDATE OF account_id OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.unassign_departed_agent_conversations();

UPDATE conversations c
SET assigned_agent_id = NULL
WHERE c.assigned_agent_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.user_id = c.assigned_agent_id
      AND p.account_id = c.account_id
  );
