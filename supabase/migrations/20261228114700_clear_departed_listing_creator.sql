-- ============================================================
-- A person who leaves a workspace is no longer the creator of its
-- listings.
--
-- properties.user_id is the member who added the listing. When a
-- contact has no agent, alerts about them go to that person, and so do
-- showcase enquiries, document and location requests and the to-dos
-- they raise. The column references auth.users ON DELETE SET NULL (021),
-- which clears it when a login is deleted. Removing somebody from the
-- team does not delete their login, it moves their profile to another
-- account, so the listings kept naming them and they went on being
-- alerted about the clients of the workspace they had left.
--
-- A trigger on profiles clears the creator when the profile moves to
-- another account, as the key does when the login is deleted. Whoever
-- reads the column already falls back to the workspace's own default
-- when it is empty.
--
-- updated_at stays: it is the date the sitemap and the listing page
-- give search engines, and top listings are ranked by it. The
-- app.deleting_login setting is the switch update_updated_at_column()
-- reads for that (20261227100200); it is put back afterwards.
--
-- The last block repairs listings that already name somebody outside
-- their account. It rewrites data, so this is not additive: apply after
-- the PR is merged into main. It replaces no function.
-- ============================================================

CREATE OR REPLACE FUNCTION public.clear_departed_listing_creator()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before TEXT := COALESCE(current_setting('app.deleting_login', true), '');
BEGIN
  PERFORM set_config('app.deleting_login', 'on', true);

  UPDATE properties
  SET user_id = NULL
  WHERE account_id = OLD.account_id
    AND user_id = OLD.user_id;

  PERFORM set_config('app.deleting_login', v_before, true);

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.clear_departed_listing_creator() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.clear_departed_listing_creator()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER clear_departed_listing_creator
  AFTER UPDATE OF account_id ON public.profiles
  FOR EACH ROW
  WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION public.clear_departed_listing_creator();

DO $$
BEGIN
  PERFORM set_config('app.deleting_login', 'on', true);

  UPDATE properties l
  SET user_id = NULL
  WHERE l.user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.user_id = l.user_id
        AND p.account_id = l.account_id
    );

  PERFORM set_config('app.deleting_login', '', true);
END;
$$;
