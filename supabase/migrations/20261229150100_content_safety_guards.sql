-- Text filter on published and cross-workspace content, and the moderation hold guard (SAF-001, SAF-005).
-- Not additive: these triggers change writes to live tables. Apply after the pull request merges.

CREATE OR REPLACE FUNCTION public.has_objectionable_text(p_text TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    p_text ~* (
      '\m('
      || 'child\s+porn\w*|porn|porno|pornographic|pornography|sex\s+chat|sex\s+video'
      || '|escort\s+services?|call\s+girls?|nudes'
      || '|fuck\w*|motherfuck\w*|cunts?|cocksuckers?|whores?'
      || '|niggers?|niggas?|faggots?'
      || '|(will|gonna|going\s+to)\s+(kill|rape|murder)\s+(you|him|her|them|your)'
      || '|madar\s?chod\w*|(behen|bhen|behan|bahen)\s?chod\w*|bh?osdi\s?ke|chutiy[ae]\w*|gaandu|rand[iy]\s?baaz\w*'
      || ')\M'
    )
    OR p_text ~ '(मादरचोद|बहनचोद|भेनचोद|भोसड़ी|भोसड़ी|चूतिय)',
    FALSE
  );
$$;

REVOKE ALL ON FUNCTION public.has_objectionable_text(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reject_objectionable_text()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_visible TEXT := TG_ARGV[0];
  v_newly_visible BOOLEAN := FALSE;
  v_column TEXT;
BEGIN
  IF v_visible <> '' THEN
    IF COALESCE((v_new ->> v_visible)::boolean, FALSE) IS FALSE THEN
      RETURN NEW;
    END IF;
    v_newly_visible := COALESCE((v_old ->> v_visible)::boolean, FALSE) IS FALSE;
  END IF;

  FOR i IN 1 .. TG_NARGS - 1 LOOP
    v_column := TG_ARGV[i];
    IF (v_newly_visible OR (v_new ->> v_column) IS DISTINCT FROM (v_old ->> v_column))
       AND public.has_objectionable_text(v_new ->> v_column) THEN
      RAISE EXCEPTION 'This text contains words that are not allowed on ConvoReal. Edit it and try again.'
        USING ERRCODE = 'CRV01', DETAIL = v_column;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_objectionable_text() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER properties_text_filter
  BEFORE INSERT OR UPDATE OF is_published, title, description, project, location, nearby_highlights
  ON public.properties FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text(
    'is_published', 'title', 'description', 'project', 'location', 'nearby_highlights');

CREATE OR REPLACE TRIGGER projects_text_filter
  BEFORE INSERT OR UPDATE OF is_published, name, description, highlights
  ON public.projects FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text(
    'is_published', 'name', 'description', 'highlights');

CREATE OR REPLACE TRIGGER showcase_settings_text_filter
  BEFORE INSERT OR UPDATE OF public_business_description, public_areas_served, public_property_expertise
  ON public.showcase_settings FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text(
    '', 'public_business_description', 'public_areas_served', 'public_property_expertise');

CREATE OR REPLACE TRIGGER agency_services_text_filter
  BEFORE INSERT OR UPDATE OF is_active, title, description, content
  ON public.agency_services FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text(
    'is_active', 'title', 'description', 'content');

CREATE OR REPLACE TRIGGER agency_articles_text_filter
  BEFORE INSERT OR UPDATE OF is_active, title, excerpt, content
  ON public.agency_articles FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text(
    'is_active', 'title', 'excerpt', 'content');

CREATE OR REPLACE TRIGGER property_bids_text_filter
  BEFORE INSERT OR UPDATE OF message, counter_message
  ON public.property_bids FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text('', 'message', 'counter_message');

CREATE OR REPLACE TRIGGER requirement_account_shares_text_filter
  BEFORE INSERT ON public.requirement_account_shares FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text('', 'brief');

CREATE OR REPLACE TRIGGER requirement_account_share_responses_text_filter
  BEFORE INSERT OR UPDATE OF note
  ON public.requirement_account_share_responses FOR EACH ROW
  EXECUTE FUNCTION public.reject_objectionable_text('', 'note');

CREATE OR REPLACE FUNCTION public.guard_property_moderation_hold()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND (
    (TG_OP = 'INSERT' AND (NEW.moderation_hold_at IS NOT NULL OR NEW.moderation_hold_reason IS NOT NULL
      OR NEW.moderation_held_files <> '{}'))
    OR (TG_OP = 'UPDATE' AND (
      NEW.moderation_hold_at IS DISTINCT FROM OLD.moderation_hold_at
      OR NEW.moderation_hold_reason IS DISTINCT FROM OLD.moderation_hold_reason
      OR NEW.moderation_held_files IS DISTINCT FROM OLD.moderation_held_files))
  ) THEN
    RAISE EXCEPTION 'Only ConvoReal can change a moderation hold'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.moderation_hold_at IS NOT NULL AND NEW.is_published THEN
    RAISE EXCEPTION 'ConvoReal has hidden this listing after a report, so it cannot be published. Contact support to ask for a review.'
      USING ERRCODE = 'CRV02';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER properties_moderation_hold_guard
  BEFORE INSERT OR UPDATE OF is_published, moderation_hold_at, moderation_hold_reason, moderation_held_files
  ON public.properties FOR EACH ROW
  EXECUTE FUNCTION public.guard_property_moderation_hold();

CREATE OR REPLACE FUNCTION public.refuse_share_grant_on_held_property()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hold_at TIMESTAMPTZ;
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- Makes a hold and a new link take turns. A hold test in the WHERE clause would skip the lock.
  SELECT p.moderation_hold_at INTO v_hold_at
  FROM properties p
  WHERE p.id = NEW.property_id
  FOR SHARE;
  IF v_hold_at IS NOT NULL THEN
    RAISE EXCEPTION 'ConvoReal has hidden this listing after a report, so it cannot be shared. Contact support to ask for a review.'
      USING ERRCODE = 'CRV02';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.refuse_share_grant_on_held_property() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER property_share_grants_hold_guard
  BEFORE INSERT OR UPDATE OF revoked_at, property_id
  ON public.property_share_grants FOR EACH ROW
  EXECUTE FUNCTION public.refuse_share_grant_on_held_property();
