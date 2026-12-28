-- ============================================================
-- 20261227064500_storage_deletion_jobs.sql
--
-- Deleting a workspace, a login or a listing removed the database
-- rows and left every stored file behind. This adds the queue the
-- /api/cron/storage-deletions job works through.
--
-- storage_deletion_jobs has no foreign key to accounts, unlike other
-- operational tables: the job has to outlive the workspace it cleans
-- up after. account_lifecycle_log is the same exception. Only the
-- service role can read or write it.
--
-- The jobs for a deleted workspace or login are queued by AFTER DELETE
-- triggers, inside the deletion's own transaction. A deletion that
-- rolls back queues nothing, and every way of deleting is covered:
-- DELETE /api/account/delete, DELETE /api/admin/organizations/[id],
-- redeem_invitation() and anything added later.
--
-- Additive: a new table, new functions and new triggers. No existing
-- object is replaced.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.storage_deletion_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('account', 'user', 'files')),
  -- The user for a 'user' job, otherwise the workspace. Not a foreign key.
  owner_id UUID NOT NULL,
  -- 'files' jobs only, "<bucket>/<path>". Emptied once the job is done.
  paths TEXT[] NOT NULL DEFAULT '{}',
  attempts INT NOT NULL DEFAULT 0,
  files_deleted INT NOT NULL DEFAULT 0,
  files_copied INT NOT NULL DEFAULT 0,
  -- Flow media left in place because a marketplace flow or a chat uses it.
  files_kept INT NOT NULL DEFAULT 0,
  last_error TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_storage_deletion_jobs_open
  ON public.storage_deletion_jobs (attempts, created_at)
  WHERE completed_at IS NULL;

ALTER TABLE public.storage_deletion_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.storage_deletion_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.storage_deletion_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.queue_account_storage_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.storage_deletion_jobs (kind, owner_id)
  VALUES ('account', OLD.id);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_account_storage_deletion() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.queue_user_storage_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.storage_deletion_jobs (kind, owner_id)
  VALUES ('user', OLD.user_id);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_user_storage_deletion() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_updated_at'
      AND tgrelid = 'public.storage_deletion_jobs'::regclass
  ) THEN
    CREATE TRIGGER set_updated_at
      BEFORE UPDATE ON public.storage_deletion_jobs
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'accounts_queue_storage_deletion'
      AND tgrelid = 'public.accounts'::regclass
  ) THEN
    CREATE TRIGGER accounts_queue_storage_deletion
      AFTER DELETE ON public.accounts
      FOR EACH ROW EXECUTE FUNCTION public.queue_account_storage_deletion();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'profiles_queue_storage_deletion'
      AND tgrelid = 'public.profiles'::regclass
  ) THEN
    CREATE TRIGGER profiles_queue_storage_deletion
      AFTER DELETE ON public.profiles
      FOR EACH ROW EXECUTE FUNCTION public.queue_user_storage_deletion();
  END IF;
END;
$$;

-- The SQL twin of storageObjectPath() in src/lib/storage/url.ts: stored
-- values are bucket-relative paths or, on older rows, absolute URLs.
CREATE OR REPLACE FUNCTION public.storage_object_path(p_value TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN v ~* '^(https?|data|blob):' THEN NULL ELSE NULLIF(v, '') END
  FROM (
    SELECT ltrim(
      split_part(
        regexp_replace(
          btrim(p_value),
          '^https?://[^?]*?/storage/v1/(object|render/image)/public/',
          '',
          'i'
        ),
        '?',
        1
      ),
      '/'
    ) AS v
  ) s;
$$;

REVOKE ALL ON FUNCTION public.storage_object_path(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.storage_object_path(TEXT) TO service_role;

-- Which workspaces show each file, in a listing or in a record made from
-- one: a photo sent in a chat outlives the imported listing it came from.
-- Reads every workspace on purpose: an imported listing carries the
-- original's file paths, and source_property_id is nulled when the
-- original goes. One row per path, so a response row cap can never hide a
-- workspace. repoint_listing_file() must update every column read here,
-- or the file is never released.
--
-- It reads every photo on the platform, and storage_object_path() is far
-- too slow for that: at 500,000 photos the lookup passed the service
-- role's 8 second limit. A value always contains the path it resolves to,
-- so everything outside the folders asked about is skipped first.
CREATE OR REPLACE FUNCTION public.listing_file_accounts(p_paths TEXT[])
RETURNS TABLE (object_path TEXT, account_ids UUID[])
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH shown AS MATERIALIZED (
    SELECT o.account_id, o.value
    FROM (
      SELECT p.account_id, v.value
      FROM public.properties p
      CROSS JOIN LATERAL unnest(
        COALESCE(p.images, '{}')
          || COALESCE(p.private_images, '{}')
          || COALESCE(p.gated_locked_images, '{}')
          || ARRAY[p.video_url]
      ) AS v(value)
      UNION ALL
      SELECT p.account_id, v.value
      FROM public.properties p
      JOIN public.image_cleanup_log l
        ON l.property_id = p.id AND l.phase = 'dereference'
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(l.snapshot -> 'images') = 'array'
          THEN l.snapshot -> 'images' ELSE '[]'::jsonb END
      ) AS v(value)
      WHERE p.images_cleanup_state = 'dereferenced'
      UNION ALL
      SELECT account_id, media_url AS value FROM public.messages
      UNION ALL
      SELECT account_id, header_media_url FROM public.broadcasts
      UNION ALL
      SELECT account_id, header_media_url FROM public.message_templates
      UNION ALL
      SELECT account_id, image_url FROM public.ad_campaigns
      UNION ALL
      SELECT account_id, image_url FROM public.agency_articles
      UNION ALL
      SELECT account_id, brand_image_url FROM public.showcase_settings
      UNION ALL
      SELECT account_id, image_path FROM public.occasion_greetings
    ) o
    WHERE o.value LIKE ANY (ARRAY(
      SELECT DISTINCT '%' || regexp_replace(w, '[^/]*$', '') || '%'
      FROM unnest(p_paths) AS w
    ))
  )
  SELECT r.object_path, array_agg(DISTINCT r.account_id)
  FROM (
    SELECT account_id, public.storage_object_path(value) AS object_path
    FROM shown
  ) r
  WHERE r.object_path = ANY (p_paths)
  GROUP BY r.object_path;
$$;

REVOKE ALL ON FUNCTION public.listing_file_accounts(TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listing_file_accounts(TEXT[]) TO service_role;

-- Which flow photos, videos and documents something still sends or shows.
-- A flow published to the marketplace is copied into every workspace with
-- the author's file address in it, and each photo sent is recorded in the
-- chat under that address. Asked once the author's workspace, and so its
-- own flows and chats, are gone. Matches on "contains the path", so the
-- only possible mistake is keeping a file.
CREATE OR REPLACE FUNCTION public.flow_media_in_use(p_paths TEXT[])
RETURNS TABLE (object_path TEXT)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH refs AS MATERIALIZED (
    SELECT DISTINCT o.value
    FROM (
      SELECT config::text AS value FROM public.marketplace_item_nodes
      UNION ALL
      SELECT config::text FROM public.flow_nodes
      UNION ALL
      SELECT media_url FROM public.messages
    ) o
    WHERE o.value LIKE ANY (ARRAY(
      SELECT DISTINCT '%' || regexp_replace(w, '[^/]*$', '') || '%'
      FROM unnest(p_paths) AS w
    ))
  )
  SELECT DISTINCT t.path
  FROM unnest(p_paths) AS t(path)
  WHERE EXISTS (SELECT 1 FROM refs r WHERE strpos(r.value, t.path) > 0);
$$;

REVOKE ALL ON FUNCTION public.flow_media_in_use(TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flow_media_in_use(TEXT[]) TO service_role;

-- The files a workspace still uses anywhere: another listing, a photo it
-- sent in a chat, a broadcast, an advert, a draft. Matches on "contains
-- the path", so the only possible mistake is keeping a file.
CREATE OR REPLACE FUNCTION public.workspace_files_in_use(
  p_account_id UUID,
  p_paths TEXT[]
)
RETURNS TABLE (object_path TEXT)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH refs AS MATERIALIZED (
    SELECT v.value
    FROM public.properties p
    CROSS JOIN LATERAL unnest(
      COALESCE(p.images, '{}')
        || COALESCE(p.private_images, '{}')
        || COALESCE(p.gated_locked_images, '{}')
        || COALESCE(p.documents, '{}')
        || ARRAY[p.video_url, p.floor_plans::text, p.floor_tenancies::text]
    ) AS v(value)
    WHERE p.account_id = p_account_id
    UNION ALL
    SELECT l.snapshot::text
    FROM public.properties p
    JOIN public.image_cleanup_log l
      ON l.property_id = p.id AND l.phase = 'dereference'
    WHERE p.account_id = p_account_id
      AND p.images_cleanup_state = 'dereferenced'
    UNION ALL
    SELECT v.value
    FROM public.projects p
    CROSS JOIN LATERAL unnest(
      COALESCE(p.images, '{}') || ARRAY[p.brochure_url]
    ) AS v(value)
    WHERE p.account_id = p_account_id
    UNION ALL
    SELECT v.value
    FROM public.public_listing_submissions s
    CROSS JOIN LATERAL unnest(s.images || s.documents) AS v(value)
    WHERE s.account_id = p_account_id AND s.status = 'pending'
    UNION ALL
    SELECT media_url FROM public.messages
    WHERE account_id = p_account_id AND media_url IS NOT NULL
    UNION ALL
    SELECT payload::text FROM public.conversation_deferred_messages
    WHERE account_id = p_account_id
    UNION ALL
    SELECT draft_data::text FROM public.property_draft_sessions
    WHERE account_id = p_account_id
    UNION ALL
    SELECT header_media_url FROM public.broadcasts
    WHERE account_id = p_account_id
    UNION ALL
    SELECT header_media_url FROM public.message_templates
    WHERE account_id = p_account_id
    UNION ALL
    SELECT image_url FROM public.ad_campaigns
    WHERE account_id = p_account_id
    UNION ALL
    SELECT image_url FROM public.agency_articles
    WHERE account_id = p_account_id
    UNION ALL
    SELECT brand_image_url FROM public.showcase_settings
    WHERE account_id = p_account_id
    UNION ALL
    SELECT image_path FROM public.occasion_greetings
    WHERE account_id = p_account_id
    UNION ALL
    SELECT storage_path FROM public.deal_documents
    WHERE account_id = p_account_id
    UNION ALL
    SELECT n.config::text
    FROM public.flow_nodes n
    JOIN public.flows f ON f.id = n.flow_id
    WHERE f.account_id = p_account_id
    UNION ALL
    SELECT s.step_config::text
    FROM public.automation_steps s
    JOIN public.automations a ON a.id = s.automation_id
    WHERE a.account_id = p_account_id
  )
  SELECT DISTINCT t.path
  FROM unnest(p_paths) AS t(path)
  WHERE EXISTS (SELECT 1 FROM refs r WHERE strpos(r.value, t.path) > 0);
$$;

REVOKE ALL ON FUNCTION public.workspace_files_in_use(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_files_in_use(UUID, TEXT[]) TO service_role;

-- Points everything of one workspace's that listing_file_accounts() reads
-- at its own copy of a file. One statement per table, so an agent's edit
-- to the same listing is never overwritten.
CREATE OR REPLACE FUNCTION public.repoint_listing_file(
  p_account_id UUID,
  p_from TEXT,
  p_to TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_listings INTEGER;
  v_ref RECORD;
BEGIN
  UPDATE public.image_cleanup_log l
  SET snapshot = jsonb_set(l.snapshot, '{images}', COALESCE((
    SELECT jsonb_agg(
      CASE WHEN public.storage_object_path(v.value) = p_from
        THEN replace(v.value, p_from, p_to) ELSE v.value END
      ORDER BY v.ord
    )
    FROM jsonb_array_elements_text(l.snapshot -> 'images')
      WITH ORDINALITY AS v(value, ord)
  ), '[]'::jsonb))
  FROM public.properties p
  WHERE p.id = l.property_id
    AND p.account_id = p_account_id
    AND p.images_cleanup_state = 'dereferenced'
    AND l.phase = 'dereference'
    AND jsonb_typeof(l.snapshot -> 'images') = 'array'
    AND strpos(l.snapshot::text, p_from) > 0;

  FOR v_ref IN
    SELECT t.table_name, t.column_name
    FROM (VALUES
      ('messages', 'media_url'),
      ('broadcasts', 'header_media_url'),
      ('message_templates', 'header_media_url'),
      ('ad_campaigns', 'image_url'),
      ('agency_articles', 'image_url'),
      ('showcase_settings', 'brand_image_url'),
      ('occasion_greetings', 'image_path')
    ) AS t(table_name, column_name)
  LOOP
    EXECUTE format(
      'UPDATE public.%1$I SET %2$I = replace(%2$I, $2, $3)
       WHERE account_id = $1
         AND strpos(%2$I, $2) > 0
         AND public.storage_object_path(%2$I) = $2',
      v_ref.table_name, v_ref.column_name
    ) USING p_account_id, p_from, p_to;
  END LOOP;

  UPDATE public.properties p
  SET
    images = ARRAY(
      SELECT CASE WHEN public.storage_object_path(v.value) = p_from
        THEN replace(v.value, p_from, p_to) ELSE v.value END
      FROM unnest(p.images) WITH ORDINALITY AS v(value, ord) ORDER BY v.ord
    ),
    private_images = ARRAY(
      SELECT CASE WHEN public.storage_object_path(v.value) = p_from
        THEN replace(v.value, p_from, p_to) ELSE v.value END
      FROM unnest(p.private_images) WITH ORDINALITY AS v(value, ord)
      ORDER BY v.ord
    ),
    gated_locked_images = ARRAY(
      SELECT CASE WHEN public.storage_object_path(v.value) = p_from
        THEN replace(v.value, p_from, p_to) ELSE v.value END
      FROM unnest(p.gated_locked_images) WITH ORDINALITY AS v(value, ord)
      ORDER BY v.ord
    ),
    video_url = CASE WHEN public.storage_object_path(p.video_url) = p_from
      THEN replace(p.video_url, p_from, p_to) ELSE p.video_url END
  WHERE p.account_id = p_account_id
    AND (
      public.storage_object_path(p.video_url) = p_from
      OR EXISTS (
        SELECT 1
        FROM unnest(
          COALESCE(p.images, '{}')
            || COALESCE(p.private_images, '{}')
            || COALESCE(p.gated_locked_images, '{}')
        ) AS v(value)
        WHERE public.storage_object_path(v.value) = p_from
      )
    );
  GET DIAGNOSTICS v_listings = ROW_COUNT;

  RETURN v_listings;
END;
$$;

REVOKE ALL ON FUNCTION public.repoint_listing_file(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.repoint_listing_file(UUID, TEXT, TEXT) TO service_role;
