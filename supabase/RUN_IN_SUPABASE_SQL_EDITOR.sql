-- ============================================================
-- 017_account_sharing.sql — Multi-user accounts (foundation)
--
-- Turns ConvoReal from single-tenant-per-user into multi-tenant-per-
-- account. Every existing user becomes the sole `owner` of a
-- freshly-created account; every existing row is backfilled with
-- that account's id. Post-apply behaviour is identical to before
-- *until* a teammate is invited (which lands in later PRs).
--
-- What this migration does
--   1. Introduces `account_role_enum` and tables `accounts` /
--      `account_invitations`.
--   2. Adds an `is_account_member(account_id, min_role)` SECURITY
--      DEFINER helper used by every policy below.
--   3. Adds `account_id` (+ `account_role` on `profiles`) to every
--      table that previously carried a `user_id` FK to auth.users.
--   4. Backfills one account per existing user and propagates
--      `account_id` to every domain row.
--   5. Drops the old `auth.uid() = user_id` policies and replaces
--      them with membership-checked equivalents. Viewers may read;
--      agents+ may write to operational data; admins+ may write to
--      settings-class tables.
--   6. Swaps `whatsapp_config.UNIQUE(user_id)` for
--      `UNIQUE(account_id)` — one WhatsApp number per account.
--   7. Swaps the `flow_runs` "one active run per (user_id, contact)"
--      unique index for `(account_id, contact_id)`.
--   8. Replaces `handle_new_user` so new signups receive a freshly-
--      created personal account *and* the `owner` role atomically.
--
-- What this migration does NOT touch
--   - `profiles.role TEXT` (legacy, unused) stays. Flag for removal
--     in a later cleanup.
--   - The `user_id` columns on domain tables stay too — they still
--     identify "the agent who owns this row" (assignment, audit).
--     They are *no longer* used for tenancy isolation.
--   - Storage buckets (avatars, flow-media) stay user-scoped. A
--     later migration will rescope flow-media to account paths.
--   - No user-facing UI changes — those are gated separately on
--     `profiles.beta_features` containing 'account_sharing' in the
--     follow-up PRs.
--
-- Idempotent — safe to run multiple times. New columns use
-- IF NOT EXISTS; policies / triggers / indexes are dropped before
-- recreate (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- ============================================================
-- TYPES
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'account_role_enum') THEN
    CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'agent', 'viewer');
  END IF;
END $$;

-- ============================================================
-- ACCOUNTS
-- ============================================================
CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  -- owner_user_id is denormalised for fast "is this user the owner of
  -- their account" reads and for the one-account-per-user invariant
  -- below. The source of truth for membership is profiles.account_id.
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One account per user (the locked design decision — single
-- membership). Drops automatically if we ever relax to many-to-many.
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_one_per_owner
  ON accounts(owner_user_id);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON accounts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- ACCOUNT_INVITATIONS
--
-- One row per outstanding invite link. We store `token_hash` (SHA-
-- 256) rather than the raw token so a leaked DB snapshot doesn't
-- yield a usable invite. The plaintext token is returned exactly
-- once by the POST endpoint at creation time and never persisted.
-- ============================================================
CREATE TABLE IF NOT EXISTS account_invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role account_role_enum NOT NULL CHECK (role <> 'owner'),
  created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_account_invitations_account_pending
  ON account_invitations(account_id, expires_at)
  WHERE accepted_at IS NULL;

ALTER TABLE account_invitations ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- PROFILE EXTENSION
--
-- account_role lives on profiles (not a separate memberships table)
-- because the design is one-account-per-user; this keeps reads cheap
-- (one row, already loaded by the auth hook).
--
-- Added BEFORE the is_account_member helper below because LANGUAGE
-- sql functions resolve column references at CREATE time (unlike
-- plpgsql, which defers to call time).
-- ============================================================
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS account_role account_role_enum;

CREATE INDEX IF NOT EXISTS idx_profiles_account_role
  ON profiles(account_id, account_role);

-- ============================================================
-- MEMBERSHIP HELPER
--
-- SECURITY DEFINER so the policy body can read `profiles` without
-- recursive RLS evaluation. Returns true iff `auth.uid()` is a
-- member of `target_account_id` with at least `min_role`.
--
-- Role hierarchy: owner > admin > agent > viewer.
-- ============================================================
CREATE OR REPLACE FUNCTION is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

ALTER FUNCTION is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role;

-- ============================================================
-- ADD account_id TO EVERY PARENT TENANT TABLE
--
-- Nullable for now — backfill runs below, then NOT NULL applied at
-- the end. Indexes too: every "list mine" query becomes "list my
-- account's", so account_id is the new hot lookup key.
-- ============================================================
ALTER TABLE contacts                       ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE tags                           ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE custom_fields                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE contact_notes                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE conversations                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE whatsapp_config                ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE message_templates              ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE pipelines                      ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE deals                          ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE broadcasts                     ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automations                    ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automation_logs                ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automation_pending_executions  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE flows                          ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE flow_runs                      ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;

-- ============================================================
-- BACKFILL
--
-- Order is load-bearing:
--   1. Create one account per existing profile (the existing user
--      is the owner).
--   2. Stamp profile.account_id / account_role from the row above.
--   3. Propagate account_id to every domain table via the profile.
--   4. Apply NOT NULL on every account_id column.
--
-- Wrapped in a DO block so a partially-applied migration (e.g.
-- accounts already exist but propagation didn't finish) re-converges
-- on re-run rather than duplicating accounts.
-- ============================================================
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'contacts', 'tags', 'custom_fields', 'contact_notes',
    'conversations', 'whatsapp_config', 'message_templates',
    'pipelines', 'deals', 'broadcasts',
    'automations', 'automation_logs', 'automation_pending_executions',
    'flows', 'flow_runs'
  ];
BEGIN
  -- (1) Create one account per existing profile whose user does not
  -- yet own one. Idempotent: skips users that already have an account.
  INSERT INTO accounts (name, owner_user_id)
  SELECT COALESCE(NULLIF(p.full_name, ''), p.email, 'My account'),
         p.user_id
  FROM profiles p
  WHERE NOT EXISTS (
    SELECT 1 FROM accounts a WHERE a.owner_user_id = p.user_id
  );

  -- (2) Stamp profile.account_id / account_role for every profile that
  -- hasn't been linked yet.
  UPDATE profiles p
  SET account_id   = a.id,
      account_role = 'owner'
  FROM accounts a
  WHERE a.owner_user_id = p.user_id
    AND p.account_id IS NULL;

  -- (3) Propagate account_id to every domain table. Uses the row's
  -- existing user_id → profiles.user_id → profiles.account_id chain.
  -- Only updates rows where account_id IS NULL so a re-run is cheap.
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format($f$
      UPDATE %I t
      SET account_id = p.account_id
      FROM profiles p
      WHERE t.user_id = p.user_id
        AND t.account_id IS NULL
    $f$, v_table);
  END LOOP;
END $$;

-- (4) NOT NULL — split out from the DO block so DDL changes happen
-- at the top transactional level. Idempotent: NOT NULL on an
-- already-NOT NULL column is a no-op error-free.
ALTER TABLE profiles                       ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE profiles                       ALTER COLUMN account_role SET NOT NULL;
ALTER TABLE contacts                       ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE tags                           ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE custom_fields                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE contact_notes                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE conversations                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE whatsapp_config                ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE message_templates              ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE pipelines                      ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE deals                          ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE broadcasts                     ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automations                    ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automation_logs                ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automation_pending_executions  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE flows                          ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE flow_runs                      ALTER COLUMN account_id   SET NOT NULL;

-- ============================================================
-- INDEXES ON account_id (every parent — these are the new hot keys)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_contacts_account                ON contacts(account_id);
CREATE INDEX IF NOT EXISTS idx_tags_account                    ON tags(account_id);
CREATE INDEX IF NOT EXISTS idx_custom_fields_account           ON custom_fields(account_id);
CREATE INDEX IF NOT EXISTS idx_contact_notes_account           ON contact_notes(account_id);
CREATE INDEX IF NOT EXISTS idx_conversations_account           ON conversations(account_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account         ON whatsapp_config(account_id);
CREATE INDEX IF NOT EXISTS idx_message_templates_account       ON message_templates(account_id);
CREATE INDEX IF NOT EXISTS idx_pipelines_account               ON pipelines(account_id);
CREATE INDEX IF NOT EXISTS idx_deals_account                   ON deals(account_id);
CREATE INDEX IF NOT EXISTS idx_broadcasts_account              ON broadcasts(account_id);
CREATE INDEX IF NOT EXISTS idx_automations_account             ON automations(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_logs_account         ON automation_logs(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_pending_account      ON automation_pending_executions(account_id);
CREATE INDEX IF NOT EXISTS idx_flows_account                   ON flows(account_id);
CREATE INDEX IF NOT EXISTS idx_flow_runs_account               ON flow_runs(account_id);

-- ============================================================
-- whatsapp_config: one WhatsApp number per ACCOUNT
--
-- Was UNIQUE(user_id). Same number cannot be configured by two
-- accounts; same account cannot register two numbers. If multi-
-- number-per-account is ever wanted, drop the unique and add a
-- "primary" boolean.
-- ============================================================
ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_user_id_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_account_id_key'
  ) THEN
    ALTER TABLE whatsapp_config ADD CONSTRAINT whatsapp_config_account_id_key UNIQUE (account_id);
  END IF;
END $$;

-- ============================================================
-- flow_runs: idempotency key swaps to (account_id, contact_id)
--
-- The "at most one active run per contact" invariant is per-account
-- now — two accounts that happen to share a contact phone number
-- must be able to run their own flows independently.
-- ============================================================
DROP INDEX IF EXISTS idx_one_active_run_per_contact;
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact
  ON flow_runs(account_id, contact_id)
  WHERE status = 'active';

-- ============================================================
-- RLS REWRITE — PARENT TABLES
--
-- Replaces every `auth.uid() = user_id` policy with the membership
-- check. Three policy tiers:
--   - viewer    : SELECT  (read-only)
--   - agent+    : SELECT + INSERT/UPDATE/DELETE (operational data)
--   - admin+    : same  + write paths on settings-class tables
--
-- The legacy `user_id` column stays on every row (still useful for
-- assignment + audit) but is no longer consulted for isolation.
-- ============================================================

-- ---- contacts ---------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY contacts_insert ON contacts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_update ON contacts FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_delete ON contacts FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- tags (settings-class) -------------------------------------
DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY tags_select ON tags FOR SELECT USING (is_account_member(account_id));
CREATE POLICY tags_insert ON tags FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY tags_update ON tags FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY tags_delete ON tags FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- custom_fields (settings-class) ----------------------------
DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY custom_fields_select ON custom_fields FOR SELECT USING (is_account_member(account_id));
CREATE POLICY custom_fields_insert ON custom_fields FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY custom_fields_update ON custom_fields FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY custom_fields_delete ON custom_fields FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- contact_notes ---------------------------------------------
DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY contact_notes_select ON contact_notes FOR SELECT USING (is_account_member(account_id));
CREATE POLICY contact_notes_insert ON contact_notes FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY contact_notes_delete ON contact_notes FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- conversations ---------------------------------------------
DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT USING (is_account_member(account_id));
CREATE POLICY conversations_insert ON conversations FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_update ON conversations FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_delete ON conversations FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- whatsapp_config (settings-class) --------------------------
DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
CREATE POLICY whatsapp_config_select ON whatsapp_config FOR SELECT USING (is_account_member(account_id));
CREATE POLICY whatsapp_config_insert ON whatsapp_config FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY whatsapp_config_update ON whatsapp_config FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY whatsapp_config_delete ON whatsapp_config FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- message_templates (settings-class) ------------------------
DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY message_templates_select ON message_templates FOR SELECT USING (is_account_member(account_id));
CREATE POLICY message_templates_insert ON message_templates FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY message_templates_update ON message_templates FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY message_templates_delete ON message_templates FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- pipelines (settings-class) --------------------------------
DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY pipelines_select ON pipelines FOR SELECT USING (is_account_member(account_id));
CREATE POLICY pipelines_insert ON pipelines FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY pipelines_update ON pipelines FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY pipelines_delete ON pipelines FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- deals ------------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY deals_select ON deals FOR SELECT USING (is_account_member(account_id));
CREATE POLICY deals_insert ON deals FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY deals_update ON deals FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY deals_delete ON deals FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- broadcasts -------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY broadcasts_select ON broadcasts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY broadcasts_update ON broadcasts FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY broadcasts_delete ON broadcasts FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- automations ------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY automations_select ON automations FOR SELECT USING (is_account_member(account_id));
CREATE POLICY automations_insert ON automations FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY automations_update ON automations FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY automations_delete ON automations FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- automation_logs -------------------------------------------
DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY automation_logs_select ON automation_logs FOR SELECT USING (is_account_member(account_id));
-- Service role inserts logs; no INSERT/UPDATE/DELETE policy for clients.

-- ---- automation_pending_executions -----------------------------
-- Service-role only (no client policies). Account_id is on the row
-- for consistency and so the cron can route account-scoped queries.

-- ---- flows ------------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY flows_select ON flows FOR SELECT USING (is_account_member(account_id));
CREATE POLICY flows_insert ON flows FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY flows_update ON flows FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY flows_delete ON flows FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- flow_runs --------------------------------------------------
DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY flow_runs_select ON flow_runs FOR SELECT USING (is_account_member(account_id));
-- Service-role driven; no client INSERT/UPDATE/DELETE.

-- ============================================================
-- RLS REWRITE — CHILD TABLES (parent-join semantics)
-- ============================================================

-- ---- contact_tags ----------------------------------------------
DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY contact_tags_select ON contact_tags FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id))
);
CREATE POLICY contact_tags_modify ON contact_tags FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
);

-- ---- contact_custom_values -------------------------------------
DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY contact_custom_values_select ON contact_custom_values FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id))
);
CREATE POLICY contact_custom_values_modify ON contact_custom_values FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
);

-- ---- messages --------------------------------------------------
DROP POLICY IF EXISTS "Users can view own messages" ON messages;
DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
CREATE POLICY messages_select ON messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id))
);
CREATE POLICY messages_modify ON messages FOR ALL USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent'))
);
-- Service-role webhook inserts (Meta deliveries) bypass RLS as before.

-- ---- pipeline_stages -------------------------------------------
DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY pipeline_stages_select ON pipeline_stages FOR SELECT USING (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id))
);
CREATE POLICY pipeline_stages_modify ON pipeline_stages FOR ALL USING (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin'))
);

-- ---- broadcast_recipients --------------------------------------
DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY broadcast_recipients_select ON broadcast_recipients FOR SELECT USING (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id))
);
CREATE POLICY broadcast_recipients_modify ON broadcast_recipients FOR ALL USING (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent'))
);

-- ---- automation_steps ------------------------------------------
DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY automation_steps_select ON automation_steps FOR SELECT USING (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id))
);
CREATE POLICY automation_steps_modify ON automation_steps FOR ALL USING (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent'))
);

-- ---- flow_nodes ------------------------------------------------
DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY flow_nodes_select ON flow_nodes FOR SELECT USING (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id))
);
CREATE POLICY flow_nodes_modify ON flow_nodes FOR ALL USING (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent'))
);

-- ---- flow_run_events -------------------------------------------
DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY flow_run_events_select ON flow_run_events FOR SELECT USING (
  EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = flow_run_events.flow_run_id AND is_account_member(r.account_id))
);

-- ---- message_reactions -----------------------------------------
DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY message_reactions_select ON message_reactions FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id)
  )
);
CREATE POLICY message_reactions_modify ON message_reactions FOR ALL USING (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id, 'agent')
  )
) WITH CHECK (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id, 'agent')
  )
);

-- ============================================================
-- RLS — PROFILES (revised)
--
-- A profile row is readable by every member of its account so the
-- Members tab can render. It is only writable by the row's own
-- user (so an admin cannot edit a teammate's name/avatar — that's
-- the teammate's own settings). Role changes happen via the
-- separate /api/account/members endpoint (admin-only, server-side).
-- ============================================================
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (auth.uid() = user_id OR is_account_member(account_id));
CREATE POLICY profiles_update ON profiles FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY profiles_insert ON profiles FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- RLS — ACCOUNTS & ACCOUNT_INVITATIONS
--
-- accounts: members read; admins+ update; nobody inserts via
-- client (the signup trigger / redeem RPC own creation).
-- invitations: admins+ full control; everyone else has no
-- visibility. The /api/invitations/[token]/peek endpoint uses the
-- service role to look up by token_hash anonymously.
-- ============================================================
DROP POLICY IF EXISTS accounts_select ON accounts;
DROP POLICY IF EXISTS accounts_update ON accounts;
CREATE POLICY accounts_select ON accounts FOR SELECT
  USING (is_account_member(id));
CREATE POLICY accounts_update ON accounts FOR UPDATE
  USING (is_account_member(id, 'admin'))
  WITH CHECK (is_account_member(id, 'admin'));

DROP POLICY IF EXISTS account_invitations_select ON account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON account_invitations;
CREATE POLICY account_invitations_select ON account_invitations FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY account_invitations_modify ON account_invitations FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ============================================================
-- SIGNUP TRIGGER — replace to also create a personal account
--
-- Every new auth.users row now produces:
--   - a fresh `accounts` row owned by them
--   - a `profiles` row linked to that account with role = 'owner'
--
-- The invite-redemption RPC (later PR) will reassign profile.account_id
-- to the inviter's account and delete the orphan personal account if
-- it's still empty.
-- ============================================================
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
  v_account_role TEXT;
  v_existing_profile RECORD;
  v_clean_phone TEXT;
  v_matched BOOLEAN := FALSE;
  v_avatar_url TEXT := NULL;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');
  
  -- Clean the new user's phone number to get the last 10 digits for matching
  IF NEW.phone IS NOT NULL AND NEW.phone <> '' THEN
    v_clean_phone := regexp_replace(NEW.phone, '\D', '', 'g');
    IF length(v_clean_phone) >= 10 THEN
      v_clean_phone := right(v_clean_phone, 10);
    END IF;
  END IF;

  -- Try to find an existing profile where the phone number matches the last 10 digits
  IF v_clean_phone IS NOT NULL AND v_clean_phone <> '' THEN
    SELECT * INTO v_existing_profile 
    FROM public.profiles 
    WHERE regexp_replace(phone, '\D', '', 'g') LIKE '%' || v_clean_phone
    LIMIT 1;
    
    IF FOUND THEN
      v_matched := TRUE;
      -- Map to the existing account and role
      v_account_id := v_existing_profile.account_id;
      v_account_role := COALESCE(v_existing_profile.account_role, 'agent');
      v_avatar_url := v_existing_profile.avatar_url;
      
      -- If new user has no full name, inherit from existing profile
      IF v_full_name = '' THEN
        v_full_name := COALESCE(v_existing_profile.full_name, '');
      END IF;
    END IF;
  END IF;

  IF NOT v_matched THEN
    -- Create a new account
    INSERT INTO public.accounts (name, owner_user_id)
    VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
    RETURNING id INTO v_account_id;
    
    v_account_role := 'owner';
  END IF;

  -- Create the profile linked to the resolved account and save phone
  INSERT INTO public.profiles (user_id, full_name, email, phone, account_id, account_role, avatar_url)
  VALUES (
    NEW.id, 
    v_full_name, 
    COALESCE(NEW.email, ''), 
    NEW.phone, 
    v_account_id, 
    v_account_role,
    v_avatar_url
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
-- ============================================================
-- 018_account_member_rpcs.sql — RPCs for member management
--
-- Why RPCs and not direct UPDATEs from the client
--
--   The `profiles_update` RLS policy from migration 017 only
--   allows a user to update their *own* profile row. That is
--   correct for self-service edits (name, avatar) but it would
--   block an admin from changing a teammate's role or moving
--   a removed member to a fresh personal account.
--
--   These three SECURITY DEFINER functions are the supervised
--   escape hatches: they bypass RLS to do exactly the writes the
--   matching API route needs, but every function self-checks the
--   caller's authority via `auth.uid()` first, so the privilege
--   bypass is scoped tightly.
--
-- Error contract
--
--   All functions raise Postgres exceptions with these SQLSTATEs:
--     42501 ("insufficient_privilege") — forbidden
--     22023 ("invalid_parameter_value") — bad input / 400
--   The `toErrorResponse` helper on the API side maps each to
--   the right HTTP status, with the RAISE message surfaced to
--   the caller.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- set_member_role(p_user_id, p_new_role)
--
-- Admin+ changes another member's role within the caller's
-- account. Cannot promote to / demote from 'owner' (that is the
-- transfer endpoint). Cannot target self.
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  -- Caller must be authenticated.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Resolve caller's account + role.
  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  -- Caller must be admin+.
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  -- Can't change own role via this endpoint.
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target.
  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  -- Target must be in caller's account.
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Owner role changes go through transfer_account_ownership.
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

ALTER FUNCTION public.set_member_role(UUID, account_role_enum) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) TO authenticated;

-- ============================================================
-- remove_account_member(p_user_id)
--
-- Admin+ removes another member from the caller's account. The
-- removed user is NOT deleted from auth.users — they keep their
-- login. Instead, a fresh personal account is created on the fly
-- and their profile is reassigned to it as 'owner'. This is the
-- mirror image of the signup trigger: the user effectively
-- "starts over" with an empty account, free to invite their own
-- teammates if they want.
--
-- Cannot target the owner. Cannot target self.
-- ============================================================
CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID  -- the new personal account id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Spin up a fresh personal account for the removed user. Mirror
  -- of handle_new_user's logic — keep them whole, just relocated.
  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

ALTER FUNCTION public.remove_account_member(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

-- ============================================================
-- transfer_account_ownership(p_new_owner_user_id)
--
-- Owner only. Atomically:
--   - demotes the current owner to 'admin'
--   - promotes the target to 'owner'
--   - updates accounts.owner_user_id
--
-- Both writes happen in the same statement-level transaction.
-- ============================================================
CREATE OR REPLACE FUNCTION public.transfer_account_ownership(
  p_new_owner_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You are already the owner'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_new_owner_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Demote current owner first so the temporary state where the
  -- account has zero owners is never visible — both writes happen
  -- in the same function transaction.
  UPDATE profiles SET account_role = 'admin'
  WHERE user_id = auth.uid();

  UPDATE profiles SET account_role = 'owner'
  WHERE user_id = p_new_owner_user_id;

  UPDATE accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_caller_account_id;
END;
$$;

ALTER FUNCTION public.transfer_account_ownership(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.transfer_account_ownership(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(UUID) TO authenticated;
-- ============================================================
-- 019_invitation_rpcs.sql — peek + redeem invitation RPCs
--
-- The third and last server-side migration in the multi-user
-- accounts series. Both functions are SECURITY DEFINER for the
-- same reason as the member RPCs in 018: the writes they need to
-- do (or, for peek, the reads) cross RLS boundaries that the
-- regular client policies (correctly) deny.
--
-- peek_invitation   — anonymous read. The /join/<token> page
--   calls this to render "You're being invited to <Account> as
--   <Role>" before the visitor signs in. Returns a uniform
--   `{ ok, reason?, account_name?, role?, expires_at? }` JSON
--   so the API route doesn't have to interpret error rows.
--
-- redeem_invitation — authenticated. Atomically moves the caller
--   from their just-created personal account to the inviter's
--   account, cleans up the orphan personal account, and stamps
--   the invitation accepted. Refuses if the caller's current
--   account holds any domain data (to avoid silent data loss).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- peek_invitation(p_token_hash text)
--
-- Anonymous read by token hash. The plaintext token never
-- reaches the DB; the route handler hashes it first.
--
-- Returns a JSON object with one of two shapes:
--   { "ok": true,  "account_name": "...", "role": "...",
--     "expires_at": "2026-..." }
--   { "ok": false, "reason": "not_found" | "expired" | "used" }
--
-- We could collapse all three failure cases to "not_found" to
-- harden against enumeration, but the join page needs the
-- distinction for UX ("This invite has expired — ask <name>
-- for a new one"). Tokens carry 256 bits of entropy, so the
-- enumeration risk is theoretical; rate-limiting the route on
-- the IP layer adds belt-and-braces.
-- ============================================================
CREATE OR REPLACE FUNCTION public.peek_invitation(
  p_token_hash TEXT
) RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_account_name TEXT;
BEGIN
  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'reason', 'used');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RETURN json_build_object('ok', false, 'reason', 'expired');
  END IF;

  SELECT name INTO v_account_name
  FROM accounts
  WHERE id = v_inv.account_id;

  RETURN json_build_object(
    'ok', true,
    'account_name', v_account_name,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at
  );
END;
$$;

ALTER FUNCTION public.peek_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.peek_invitation(TEXT) FROM PUBLIC;
-- `anon` so the /join/<token> page can call this before the user
-- signs in; `authenticated` so the same page works when already
-- signed in (e.g. existing user clicks a forwarded link).
GRANT EXECUTE ON FUNCTION public.peek_invitation(TEXT) TO anon, authenticated;

-- ============================================================
-- redeem_invitation(p_token_hash text)
--
-- Authenticated. The caller's auth.uid() is used both to scope
-- the move ("which profile am I editing?") and as the safety
-- check ("do you have any data we'd lose?").
--
-- Refusal codes (SQLSTATE):
--   22023 — invite invalid (not_found / used / expired)
--   42501 — caller not authenticated
--   23505 — caller's account has data (would be lost by joining)
--           NOTE: we reuse Postgres's "unique_violation" code here
--           rather than invent a custom SQLSTATE because there's
--           no proper standard SQLSTATE for "conflict"; the route
--           handler maps it to HTTP 409.
--
-- Order of operations
--   1. Lock the invite row (FOR UPDATE) so two concurrent redeems
--      of the same token can't both succeed.
--   2. Read caller's current account_id.
--   3. Verify caller is the sole owner of their current account
--      AND that the account has zero domain rows. (If the caller
--      already joined someone else's account once, their
--      profile.account_id points there, not to a personal account
--      they own — that case fails the "is owner" check and
--      surfaces as 23505.)
--   4. Move profile.account_id + account_role to invite's.
--   5. Mark invitation accepted (token_hash stays, so the same
--      token can't be re-used).
--   6. Delete the old personal account. The ON DELETE CASCADE on
--      `accounts(id) ← profiles.account_id` would normally try to
--      delete the caller's profile too, but step 4 already moved
--      them to the new account, so the cascade is a no-op.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller's current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter's account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they're either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they'd abandon
  --     their team to join the inviter's).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn't try to nuke this user's profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
-- ============================================================
-- 020_account_sharing_followups.sql — review-board fixes for
-- the multi-user accounts series (#167-#177).
--
-- Two concerns this migration addresses:
--
--   1. Engine dispatch indexes — the per-inbound automations and
--      flows lookups now scope by `account_id + trigger_type/status
--      + is_active/status='active'`. The pre-017 partial indexes
--      (`idx_automations_active_trigger`, no flows equivalent) were
--      account-blind. For shared accounts with 100+ teammates each
--      authoring rules, the planner ends up post-filtering by
--      account_id. Composite partial indexes drop the post-filter
--      cost to zero on the hot path.
--
--   2. Flow-media storage scoping — migration 016 created the
--      `flow-media` bucket with per-user RLS policies keyed on
--      `auth.uid() = path[0]`. After the multi-user move, flows
--      are account-scoped but the storage paths remained user-
--      scoped: an agent who left the account would orphan every
--      flow node referencing media they had uploaded. This
--      migration switches the write policies to account-scoped
--      paths (`account-<account_id>/...`) while leaving the
--      legacy `<auth.uid()>/...` paths writable by their original
--      uploader for backward compatibility. The bucket is public,
--      so reads are unchanged.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- COMPOSITE INDEXES — engine dispatch hot path
-- ============================================================

-- `runAutomationsForTrigger` queries
--   automations WHERE account_id = X AND trigger_type = Y AND is_active = TRUE
-- Migration 006 added a partial index on (trigger_type) WHERE is_active.
-- Composite + partial index lets the planner answer all three predicates
-- from one index lookup. The existing partial index can stay as belt-and-
-- braces for any code path that filters only by trigger_type.
CREATE INDEX IF NOT EXISTS idx_automations_account_active_trigger
  ON automations(account_id, trigger_type)
  WHERE is_active = TRUE;

-- `findEntryFlow` queries
--   flows WHERE account_id = X AND status = 'active'
-- Migration 017 only added `idx_flows_account`; this partial composite
-- is tuned for the engine's lookup and skips archived/draft rows.
CREATE INDEX IF NOT EXISTS idx_flows_account_active
  ON flows(account_id)
  WHERE status = 'active';

-- ============================================================
-- FLOW-MEDIA STORAGE — account-scoped writes
--
-- New path convention: `account-<uuid>/<timestamp>-<base>.<ext>`
-- Legacy path convention: `<uuid>/<timestamp>-<base>.<ext>` (where
-- the uuid is auth.uid() — preserved for back-compat).
--
-- Reads stay public (the bucket is public so Meta can fetch media
-- URLs without credentials). Only the write policies change.
--
-- Drop existing per-user policies and replace with account-aware
-- ones that accept either path convention.
-- ============================================================
DROP POLICY IF EXISTS "Users can upload their own flow media" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own flow media" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own flow media" ON storage.objects;

DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      -- New: any account member uploading under their account's folder.
      -- `'account-' || account_id` is how we namespace the folder, so
      -- two accounts that happen to be in the same Supabase project
      -- can never accidentally collide.
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      -- Legacy: the original uploader keeps write access to files they
      -- already uploaded under the pre-020 path convention.
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

-- Public read policy from 016 stays as-is; reads cross both path
-- conventions without modification.

-- ============================================================
-- 021_real_estate_inventory.sql — Real Estate Inventory module
-- ============================================================

CREATE TABLE IF NOT EXISTS properties (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  price NUMERIC NOT NULL,
  location TEXT NOT NULL,
  type TEXT NOT NULL, -- e.g. Apartment, House, Villa, Land, Commercial
  status TEXT NOT NULL DEFAULT 'Available', -- e.g. Available, Under Contract, Sold, Off Market
  bedrooms INTEGER,
  bathrooms INTEGER,
  area_sqft NUMERIC,
  is_published BOOLEAN DEFAULT false,
  features TEXT[] DEFAULT '{}',
  images TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for tenancy scoping
CREATE INDEX IF NOT EXISTS idx_properties_account ON properties(account_id);

-- Enable RLS
ALTER TABLE properties ENABLE ROW LEVEL SECURITY;

-- Select policy: any member of the account can read
DROP POLICY IF EXISTS properties_select ON properties;
CREATE POLICY properties_select ON properties FOR SELECT USING (
  is_account_member(account_id)
);

-- Modify policy: agent or higher can insert/update/delete
DROP POLICY IF EXISTS properties_modify ON properties;
CREATE POLICY properties_modify ON properties FOR ALL USING (
  is_account_member(account_id, 'agent')
) WITH CHECK (
  is_account_member(account_id, 'agent')
);

-- Add update trigger for updated_at column
DROP TRIGGER IF EXISTS set_properties_updated_at ON properties;
CREATE TRIGGER set_properties_updated_at BEFORE UPDATE ON properties
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 022_property_improvements.sql
-- Adds new specifications and storage bucket for properties
-- ============================================================

-- 1. Add new columns to properties table
ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS land_area NUMERIC,
  ADD COLUMN IF NOT EXISTS super_built_area NUMERIC,
  ADD COLUMN IF NOT EXISTS sublocality TEXT,
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS state TEXT;

-- 2. Create the property-images Supabase Storage bucket
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'property-images',
  'property-images',
  TRUE,
  5242880, -- 5 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. Storage policies for property-images bucket
DROP POLICY IF EXISTS "Property images are publicly readable" ON storage.objects;
CREATE POLICY "Property images are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'property-images');

DROP POLICY IF EXISTS "Agents can upload property images" ON storage.objects;
CREATE POLICY "Agents can upload property images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'property-images'
    -- Checks if folder name (account_id) belongs to user and user is agent+
    AND is_account_member(((storage.foldername(name))[1])::uuid, 'agent')
  );

DROP POLICY IF EXISTS "Agents can update property images" ON storage.objects;
CREATE POLICY "Agents can update property images"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'property-images'
    AND is_account_member(((storage.foldername(name))[1])::uuid, 'agent')
  );

DROP POLICY IF EXISTS "Agents can delete property images" ON storage.objects;
CREATE POLICY "Agents can delete property images"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'property-images'
    AND is_account_member(((storage.foldername(name))[1])::uuid, 'agent')
  );

-- ============================================================
-- 023_add_project_column.sql
-- Adds project name column to properties table
-- ============================================================

ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS project TEXT;

-- ============================================================
-- 024_add_commercial_fields.sql
-- Adds land_zone and ideal_for columns to properties table
-- ============================================================

ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS land_zone TEXT,
  ADD COLUMN IF NOT EXISTS ideal_for TEXT;

-- ============================================================
-- 025_add_advanced_real_estate_fields.sql
-- Adds advanced spec fields: area units, dimensions, road details, and nearby highlights.
-- ============================================================

ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS area_unit TEXT DEFAULT 'Sq.Ft.',
  ADD COLUMN IF NOT EXISTS land_area_unit TEXT DEFAULT 'Sq.Ft.',
  ADD COLUMN IF NOT EXISTS dimensions TEXT,
  ADD COLUMN IF NOT EXISTS road_width NUMERIC,
  ADD COLUMN IF NOT EXISTS road_width_unit TEXT DEFAULT 'Feet',
  ADD COLUMN IF NOT EXISTS facing_direction TEXT,
  ADD COLUMN IF NOT EXISTS nearby_highlights TEXT[] DEFAULT '{}';

-- ============================================================
-- 026_add_contact_real_estate_preferences.sql
-- Adds real estate preferences to contacts: budget, areas, and interests.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS min_budget NUMERIC,
  ADD COLUMN IF NOT EXISTS max_budget NUMERIC,
  ADD COLUMN IF NOT EXISTS no_budget BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS areas_of_interest TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS property_interests TEXT[] DEFAULT '{}';


-- ============================================================
-- Update message_templates table for Meta Integration
-- (Adds missing columns like header_media_url, sample_values, etc. 
-- and upgrades status check constraints to uppercase)
-- ============================================================
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS sample_values JSONB,
  ADD COLUMN IF NOT EXISTS meta_template_id TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS quality_score TEXT,
  ADD COLUMN IF NOT EXISTS header_handle TEXT,
  ADD COLUMN IF NOT EXISTS header_media_url TEXT,
  ADD COLUMN IF NOT EXISTS submission_error TEXT,
  ADD COLUMN IF NOT EXISTS last_submitted_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_quality_score_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_quality_score_check
      CHECK (quality_score IS NULL OR quality_score IN ('GREEN', 'YELLOW', 'RED'));
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'message_templates'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%'
  ) THEN
    EXECUTE (
      SELECT 'ALTER TABLE message_templates DROP CONSTRAINT ' || quote_ident(conname)
      FROM pg_constraint c
      WHERE c.conrelid = 'message_templates'::regclass
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%'
      LIMIT 1
    );
  END IF;
END $$;

UPDATE message_templates SET status = 'DRAFT'    WHERE status = 'Draft';
UPDATE message_templates SET status = 'PENDING'  WHERE status = 'Pending';
UPDATE message_templates SET status = 'APPROVED' WHERE status = 'Approved';
UPDATE message_templates SET status = 'REJECTED' WHERE status = 'Rejected';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_status_meta_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_status_meta_check
      CHECK (status IN (
        'DRAFT',
        'PENDING',
        'APPROVED',
        'REJECTED',
        'PAUSED',
        'DISABLED',
        'IN_APPEAL',
        'PENDING_DELETION'
      ));
  END IF;
END $$;

ALTER TABLE message_templates ALTER COLUMN status SET DEFAULT 'DRAFT';


-- ============================================================
-- Message Template Seed
-- Seed standard templates to share property details via WhatsApp.
-- Run this in the Supabase SQL editor to create the template.
-- ============================================================
DO $$
DECLARE
  r RECORD;
BEGIN
  -- Iterate through every distinct account/user in profiles to seed templates for everyone
  FOR r IN (
    SELECT DISTINCT ON (account_id) user_id, account_id 
    FROM profiles 
    WHERE account_id IS NOT NULL
  ) LOOP
    -- Delete existing if any to avoid uniqueness clashes
    DELETE FROM message_templates 
    WHERE name = 'share_property_details' 
      AND account_id = r.account_id;

    INSERT INTO message_templates (
      user_id,
      account_id,
      name,
      category,
      language,
      header_type,
      header_content,
      body_text,
      status
    )
    VALUES (
      r.user_id,
      r.account_id,
      'share_property_details',
      'Marketing',
      'en_US',
      'text',
      'New Property: {{1}}',
      'Hello! Hi {{1}},

Here are the details for the property you showed interest in:

🏡 *{{2}}*
📍 Location: {{3}}
💰 Price: {{4}}
📐 Area: {{5}}

Highlights:
{{6}}

Please let me know if you would like to arrange a site visit or need more details.

Regards,
{{7}}
PV Realty',
      'APPROVED'
    );

    -- Also seed an image-header version of the template for sharing property details
    DELETE FROM message_templates 
    WHERE name = 'share_property_details_with_image' 
      AND account_id = r.account_id;

    INSERT INTO message_templates (
      user_id,
      account_id,
      name,
      category,
      language,
      header_type,
      header_media_url,
      body_text,
      buttons,
      status
    )
    VALUES (
      r.user_id,
      r.account_id,
      'share_property_details_with_image',
      'Marketing',
      'en_US',
      'image',
      'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1200&q=80',
      'Hello! Hi {{1}},

Here are the details for the property you showed interest in:

🏡 *{{2}}*
📍 Location: {{3}}
💰 Price: {{4}}
📐 Area: {{5}}

Highlights:
{{6}}

Please let me know if you would like to arrange a site visit or need more details.

Regards,
{{7}}
PV Realty',
      '[
        {"type": "URL", "text": "View Photo Gallery", "url": "https://pvrealty.in/properties"},
        {"type": "PHONE_NUMBER", "text": "Contact Agent", "phone_number": "+919999999999"}
      ]'::jsonb,
      'APPROVED'
    );
  END LOOP;
END $$;

-- Create appointments table
CREATE TABLE IF NOT EXISTS appointments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  location TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Create todos table
CREATE TABLE IF NOT EXISTS todos (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  due_date TIMESTAMPTZ,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  completed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE todos ENABLE ROW LEVEL SECURITY;

-- Add RLS Policies
DROP POLICY IF EXISTS "Users can manage own account appointments" ON appointments;
CREATE POLICY "Users can manage own account appointments" ON appointments
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.user_id = auth.uid()
        AND profiles.account_id = appointments.account_id
    )
  );

DROP POLICY IF EXISTS "Users can manage own account todos" ON todos;
CREATE POLICY "Users can manage own account todos" ON todos
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.user_id = auth.uid()
        AND profiles.account_id = todos.account_id
    )
  );

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_appointments_account ON appointments(account_id);
CREATE INDEX IF NOT EXISTS idx_appointments_contact ON appointments(contact_id);
CREATE INDEX IF NOT EXISTS idx_appointments_property ON appointments(property_id);
CREATE INDEX IF NOT EXISTS idx_todos_account ON todos(account_id);
CREATE INDEX IF NOT EXISTS idx_todos_user ON todos(user_id);

-- ============================================================
-- 028_add_todos_relations.sql — Add contact and property mentions in To-Dos
-- ============================================================

-- 1. Add contact_id and property_id to todos table
ALTER TABLE todos 
  ADD COLUMN IF NOT EXISTS contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS property_id UUID REFERENCES properties(id) ON DELETE SET NULL;

-- 2. Indexes for performance
CREATE INDEX IF NOT EXISTS idx_todos_contact ON todos(contact_id);
CREATE INDEX IF NOT EXISTS idx_todos_property ON todos(property_id);

-- ============================================================
-- 029_add_contacts_classification.sql — Add classification to contacts
-- ============================================================

-- 1. Add classification column to contacts table with constraints
ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS classification TEXT NOT NULL DEFAULT 'Others' 
  CHECK (classification IN ('Owner', 'Seller', 'Buyer', 'Agent', 'Others'));

-- ============================================================
-- 030_add_contacts_review_status.sql — Add review status to contacts
-- ============================================================

-- Add review status to contacts table
ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active' 
  CHECK (status IN ('active', 'pending_review'));

CREATE INDEX IF NOT EXISTS idx_contacts_status ON contacts(status);

-- ============================================================
-- 031_add_referrer_and_property_owner.sql — Add referrer to contacts & owner to properties
-- ============================================================

-- Add referrer text and referrer_contact_id to contacts
ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS referrer TEXT,
  ADD COLUMN IF NOT EXISTS referrer_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_contacts_referrer_contact ON contacts(referrer_contact_id);

-- Add owner_contact_id to properties referencing contacts
ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS owner_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_properties_owner_contact ON properties(owner_contact_id);

-- ============================================================
-- 032_add_contacts_requirements.sql — Add requirements to contacts
-- ============================================================

-- Add requirements column to contacts
ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS requirements TEXT;

-- ============================================================
-- 033_add_showcase_settings.sql — Create showcase_settings table
-- ============================================================

-- Create showcase_settings table
CREATE TABLE IF NOT EXISTS showcase_settings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  website_name TEXT NOT NULL DEFAULT 'ConvoReal',
  website_url TEXT NOT NULL DEFAULT 'https://www.convoreal.com',
  contact_phone TEXT NOT NULL DEFAULT '',
  whatsapp_message_template TEXT NOT NULL DEFAULT 'Hi! I am interested in your property "{title}" in {location}. Please share details.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE showcase_settings ENABLE ROW LEVEL SECURITY;

-- Select policy: any member of the account can read
DROP POLICY IF EXISTS showcase_settings_select ON showcase_settings;
CREATE POLICY showcase_settings_select ON showcase_settings FOR SELECT USING (
  is_account_member(account_id)
);

-- Modify policy: agent or higher can modify settings
DROP POLICY IF EXISTS showcase_settings_modify ON showcase_settings;
CREATE POLICY showcase_settings_modify ON showcase_settings FOR ALL USING (
  is_account_member(account_id, 'agent')
) WITH CHECK (
  is_account_member(account_id, 'agent')
);

-- Add update trigger for updated_at column
DROP TRIGGER IF EXISTS set_showcase_settings_updated_at ON showcase_settings;
CREATE TRIGGER set_showcase_settings_updated_at BEFORE UPDATE ON showcase_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();


-- ============================================================
-- 034_add_property_google_map_link.sql — Add google_map_link column to properties
-- and link contacts to their last inquired property
-- ============================================================

ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS google_map_link TEXT;

-- Add last_inquired_property_id to contacts
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS last_inquired_property_id UUID REFERENCES properties(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_contacts_last_inquired_property ON contacts(last_inquired_property_id);


-- ============================================================
-- 035_add_property_code.sql — Add sequence and property_code column to properties table
-- ============================================================

-- Create sequence starting at 1001 for sequential human-readable codes
CREATE SEQUENCE IF NOT EXISTS property_code_seq START WITH 1001;

-- Add property_code column to properties table
ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS property_code TEXT DEFAULT 'PROP-' || nextval('property_code_seq');

-- Backfill any existing properties that don't have code
UPDATE properties 
  SET property_code = 'PROP-' || nextval('property_code_seq')
  WHERE property_code IS NULL;

-- Make it unique and index it
CREATE UNIQUE INDEX IF NOT EXISTS idx_properties_property_code ON properties(property_code);


-- ============================================================
-- 036_add_contacts_lead_temp_and_last_contacted.sql — Add lead_temp, last_contacted_at, and message trigger
-- ============================================================

-- Add lead_temp column to differentiate HOT/COLD/Not Responding/Dead contacts
ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS lead_temp TEXT DEFAULT NULL
  CHECK (lead_temp IN ('HOT', 'COLD', 'Not Responding', 'Dead'));

-- Add last_contacted_at column to track last communication timestamp
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;

-- Create index on lead_temp and last_contacted_at for performance
CREATE INDEX IF NOT EXISTS idx_contacts_lead_temp ON contacts(lead_temp);
CREATE INDEX IF NOT EXISTS idx_contacts_last_contacted_at ON contacts(last_contacted_at);

-- Backfill last_contacted_at for existing contacts from their messages
UPDATE contacts c
SET last_contacted_at = (
  SELECT MAX(m.created_at)
  FROM messages m
  JOIN conversations conv ON conv.id = m.conversation_id
  WHERE conv.contact_id = c.id
)
WHERE c.last_contacted_at IS NULL;

-- Create trigger function to update contact's last_contacted_at on new messages
CREATE OR REPLACE FUNCTION public.update_contact_last_contacted()
RETURNS TRIGGER AS $$
DECLARE
  v_contact_id UUID;
BEGIN
  SELECT contact_id INTO v_contact_id
  FROM public.conversations
  WHERE id = NEW.conversation_id;

  IF v_contact_id IS NOT NULL THEN
    UPDATE public.contacts
    SET last_contacted_at = NEW.created_at
    WHERE id = v_contact_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Create the trigger
DROP TRIGGER IF EXISTS tr_update_contact_last_contacted ON messages;
CREATE TRIGGER tr_update_contact_last_contacted
  AFTER INSERT ON messages
  FOR EACH ROW
  EXECUTE FUNCTION public.update_contact_last_contacted();

-- ============================================================
-- 037_add_flyer_ai_provider.sql — Add flyer_ai_provider column to showcase_settings table
-- ============================================================

ALTER TABLE showcase_settings
  ADD COLUMN IF NOT EXISTS flyer_ai_provider TEXT NOT NULL DEFAULT 'huggingface';

ALTER TABLE showcase_settings
  DROP CONSTRAINT IF EXISTS showcase_settings_flyer_ai_provider_check;
ALTER TABLE showcase_settings
  ADD CONSTRAINT showcase_settings_flyer_ai_provider_check
  CHECK (flyer_ai_provider IN ('google', 'huggingface', 'stability'));

ALTER TABLE showcase_settings
  ADD COLUMN IF NOT EXISTS flyer_stability_model TEXT NOT NULL DEFAULT 'sd3.5-large'
  CHECK (flyer_stability_model IN ('sd3.5-large', 'sd3.5-large-turbo', 'sd3.5-medium', 'ultra'));

-- ============================================================
-- 038_add_currency_to_showcase_settings.sql — Add currency column to showcase_settings table
-- ============================================================

ALTER TABLE showcase_settings 
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR';


-- ============================================================
-- 039_add_property_to_deals.sql — Link deals to properties in inventory
-- ============================================================

ALTER TABLE deals 
  ADD COLUMN IF NOT EXISTS property_id UUID REFERENCES properties(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_deals_property ON deals(property_id);


-- ============================================================
-- 040_add_brokerage_to_deals.sql — Add brokerage columns to deals table
-- ============================================================

ALTER TABLE deals 
  ADD COLUMN IF NOT EXISTS brokerage_type TEXT CHECK (brokerage_type IN ('percentage', 'fixed')) DEFAULT 'percentage',
  ADD COLUMN IF NOT EXISTS brokerage_value NUMERIC(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS brokerage_amount NUMERIC(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS brokerage_paid_at TIMESTAMPTZ;


-- ============================================================
-- 041_add_source_to_contacts.sql — Add source column to contacts table
-- ============================================================

ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS source TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_contacts_source ON contacts(source);


-- ============================================================
-- 042_create_rera_projects_table.sql
-- Creates rera_projects table to store all sourced real estate projects
-- ============================================================

CREATE TABLE IF NOT EXISTS rera_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rera_registration_number TEXT UNIQUE, -- e.g. PRM/KA/RERA/...
  name TEXT NOT NULL,                  -- Project name (e.g. Prestige Lakeside Habitat)
  promoter_name TEXT,                  -- Developer name (e.g. Prestige Group)
  project_type TEXT,                   -- Apartment, Villa, Layout/Plot
  sublocality TEXT,                    -- Resolved area (e.g. Whitefield, Sarjapur)
  city TEXT DEFAULT 'Bangalore',
  state TEXT DEFAULT 'Karnataka',
  address TEXT,
  completion_date DATE,
  total_units INTEGER,
  total_land_area NUMERIC,
  location_coordinates TEXT,           -- Latitude, Longitude string representation
  source TEXT CHECK (source IS NULL OR source IN ('rera', 'curated', 'ai')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable full-text search indexing on name & sublocality for fast lookups
CREATE INDEX IF NOT EXISTS idx_rera_projects_search 
  ON rera_projects USING gin (to_tsvector('english', name || ' ' || COALESCE(sublocality, '')));

-- Row Level Security
ALTER TABLE rera_projects ENABLE ROW LEVEL SECURITY;

-- Allow read-only access for authenticated users
DROP POLICY IF EXISTS "Allow authenticated users to read RERA projects" ON rera_projects;
CREATE POLICY "Allow authenticated users to read RERA projects"
  ON rera_projects FOR SELECT
  TO authenticated
  USING (true);

-- Allow service_role to insert/update projects (for script data insertion)
DROP POLICY IF EXISTS "Allow service_role full access to RERA projects" ON rera_projects;
CREATE POLICY "Allow service_role full access to RERA projects"
  ON rera_projects FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);


-- ============================================================
-- 043_add_property_draft_sessions.sql
-- Creates property_draft_sessions table to track active chatbot 
-- parsing sessions per owner/contact.
-- Also adds phone column to profiles table.
-- ============================================================

-- Add phone column to profiles table
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS phone TEXT;
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON profiles(phone);


CREATE TABLE IF NOT EXISTS property_draft_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  draft_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting', 'awaiting_confirmation')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(contact_id)
);

-- Index for tenancy and lookup scoping
CREATE INDEX IF NOT EXISTS idx_property_draft_sessions_contact ON property_draft_sessions(contact_id);

-- Enable RLS
ALTER TABLE property_draft_sessions ENABLE ROW LEVEL SECURITY;

-- Select policy: any member of the account can read
DROP POLICY IF EXISTS draft_sessions_select ON property_draft_sessions;
CREATE POLICY draft_sessions_select ON property_draft_sessions FOR SELECT USING (
  is_account_member(account_id)
);

-- Modify policy: agent or higher can insert/update/delete
DROP POLICY IF EXISTS draft_sessions_modify ON property_draft_sessions;
CREATE POLICY draft_sessions_modify ON property_draft_sessions FOR ALL USING (
  is_account_member(account_id, 'agent')
) WITH CHECK (
  is_account_member(account_id, 'agent')
);

-- Add update trigger for updated_at column
DROP TRIGGER IF EXISTS set_draft_sessions_updated_at ON property_draft_sessions;
CREATE TRIGGER set_draft_sessions_updated_at BEFORE UPDATE ON property_draft_sessions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();


-- ============================================================
-- 044_add_rental_income_and_roi.sql
-- Adds rental_income and roi columns to properties table
-- ============================================================

ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS rental_income NUMERIC,
  ADD COLUMN IF NOT EXISTS roi NUMERIC;


-- ============================================================
-- 045_add_appointment_reminders.sql
-- Adds reminder check columns to appointments table
-- Seeds default property visit reminder template for existing accounts
-- ============================================================

-- Add reminder columns to appointments table
ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS reminder_24h_sent BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_2h_sent BOOLEAN NOT NULL DEFAULT false;

-- Create default message template for existing accounts
DELETE FROM message_templates WHERE name = 'property_visit_reminder';

INSERT INTO message_templates (user_id, account_id, name, category, language, body_text, status)
SELECT 
  a.owner_user_id,
  a.id as account_id,
  'property_visit_reminder' as name,
  'Utility' as category,
  'en_US' as language,
  'Hi {{1}}, this is a friendly reminder for your scheduled property visit for "{{2}}" on {{3}}. Location: {{4}}. Regards, {{5}}.' as body_text,
  'APPROVED' as status
FROM accounts a;


-- ============================================================
-- 046_add_contact_draft_sessions.sql
-- Creates contact_draft_sessions table to track active chatbot 
-- contact parsing sessions per owner/contact.
-- ============================================================

CREATE TABLE IF NOT EXISTS contact_draft_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  draft_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting', 'awaiting_confirmation')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(contact_id)
);

-- Index for tenancy and lookup scoping
CREATE INDEX IF NOT EXISTS idx_contact_draft_sessions_contact ON contact_draft_sessions(contact_id);

-- Enable RLS
ALTER TABLE contact_draft_sessions ENABLE ROW LEVEL SECURITY;

-- Select policy: any member of the account can read
DROP POLICY IF EXISTS contact_draft_sessions_select ON contact_draft_sessions;
CREATE POLICY contact_draft_sessions_select ON contact_draft_sessions FOR SELECT USING (
  is_account_member(account_id)
);

-- Modify policy: agent or higher can insert/update/delete
DROP POLICY IF EXISTS contact_draft_sessions_modify ON contact_draft_sessions;
CREATE POLICY contact_draft_sessions_modify ON contact_draft_sessions FOR ALL USING (
  is_account_member(account_id, 'agent')
) WITH CHECK (
  is_account_member(account_id, 'agent')
);

-- Add update trigger for updated_at column
DROP TRIGGER IF EXISTS set_contact_draft_sessions_updated_at ON contact_draft_sessions;
CREATE TRIGGER set_contact_draft_sessions_updated_at BEFORE UPDATE ON contact_draft_sessions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();


-- ============================================================
-- 047_add_property_listing_source.sql
-- Adds listing_source column to properties table to identify
-- whether a property is direct from the owner or referred by an agent.
-- ============================================================

ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS listing_source TEXT NOT NULL DEFAULT 'owner'
  CHECK (listing_source IN ('owner', 'agent'));

-- Create index to optimize filtering by source
CREATE INDEX IF NOT EXISTS idx_properties_listing_source ON properties(listing_source);


-- ============================================================
-- 048_add_contacts_min_roi.sql
-- Adds min_roi column to contacts table
-- ============================================================

ALTER TABLE contacts 
  ADD COLUMN IF NOT EXISTS min_roi NUMERIC CHECK (min_roi >= 0);

COMMENT ON COLUMN contacts.min_roi IS 'Minimum expected rental yield ROI (%) for buyer profiles.';


-- ============================================================
-- 053_add_catalog_id_to_whatsapp_config.sql
-- Add catalog_id and auto_sync_catalog columns to whatsapp_config
-- and meta_catalog fields to properties
-- ============================================================

ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS catalog_id TEXT;
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS auto_sync_catalog BOOLEAN DEFAULT FALSE NOT NULL;

ALTER TABLE properties ADD COLUMN IF NOT EXISTS meta_catalog_synced_at TIMESTAMPTZ;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS meta_catalog_error TEXT;

-- ============================================================
-- 054_add_meta_pixel_id_to_showcase_settings.sql
-- Add meta_pixel_id to showcase_settings table
-- ============================================================

ALTER TABLE showcase_settings ADD COLUMN IF NOT EXISTS meta_pixel_id TEXT;

-- ============================================================
-- 055_add_subdomain_to_showcase_settings.sql
-- Add subdomain to showcase_settings table with unique constraint
-- ============================================================

ALTER TABLE showcase_settings ADD COLUMN IF NOT EXISTS subdomain TEXT;

-- Enforce unique constraint on subdomain column (ignores multiple NULL values)
ALTER TABLE showcase_settings DROP CONSTRAINT IF EXISTS showcase_settings_subdomain_unique;
ALTER TABLE showcase_settings ADD CONSTRAINT showcase_settings_subdomain_unique UNIQUE (subdomain);

-- ============================================================
-- 056_alter_showcase_settings_branding_defaults.sql
-- Alter default values for showcase_settings to ConvoReal / convoreal.com branding
-- ============================================================

ALTER TABLE showcase_settings ALTER COLUMN website_name SET DEFAULT 'ConvoReal';
ALTER TABLE showcase_settings ALTER COLUMN website_url SET DEFAULT 'https://www.convoreal.com';


-- ============================================================
-- 057_add_rental_vertical_fields.sql
-- Adds rental vertical columns to the properties table
-- ============================================================

ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS listing_type TEXT CHECK (listing_type IN ('Sale', 'Rent')) DEFAULT 'Sale',
  ADD COLUMN IF NOT EXISTS rent_per_month NUMERIC,
  ADD COLUMN IF NOT EXISTS maintenance NUMERIC,
  ADD COLUMN IF NOT EXISTS advance NUMERIC,
  ADD COLUMN IF NOT EXISTS gst NUMERIC;


-- ============================================================
-- 058_add_property_documents.sql
-- Adds documents array column to the properties table and creates
-- the property-documents storage bucket on Supabase.
-- ============================================================

ALTER TABLE properties 
  ADD COLUMN IF NOT EXISTS documents TEXT[] DEFAULT '{}';

-- Create the property-documents bucket
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'property-documents',
  'property-documents',
  TRUE,
  104857600, -- 100 MB limit, matching WhatsApp's own document ceiling
  ARRAY[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'image/png',
    'image/jpeg',
    'image/webp',
    'text/plain'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- RLS Policies for property-documents
DROP POLICY IF EXISTS "Property documents are publicly readable" ON storage.objects;
CREATE POLICY "Property documents are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'property-documents');

DROP POLICY IF EXISTS "Users can upload property documents" ON storage.objects;
CREATE POLICY "Users can upload property documents"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'property-documents'
  );

DROP POLICY IF EXISTS "Users can update property documents" ON storage.objects;
CREATE POLICY "Users can update property documents"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'property-documents'
  );

DROP POLICY IF EXISTS "Users can delete property documents" ON storage.objects;
CREATE POLICY "Users can delete property documents"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'property-documents'
  );


-- ============================================================
-- 059_create_email_sync_configs.sql
-- Create email_sync_configs table for multi-tenant lead sync management
-- ============================================================

CREATE TABLE IF NOT EXISTS email_sync_configs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  is_active BOOLEAN DEFAULT TRUE NOT NULL,
  auto_reply_enabled BOOLEAN DEFAULT FALSE NOT NULL,
  auto_reply_text TEXT,
  
  -- Verification capture columns for self-served email setup
  last_verification_code TEXT,
  last_verification_link TEXT,
  last_verification_at TIMESTAMPTZ,
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(account_id)
);

-- Ensure columns exist if table was already created
ALTER TABLE email_sync_configs ADD COLUMN IF NOT EXISTS last_verification_code TEXT;
ALTER TABLE email_sync_configs ADD COLUMN IF NOT EXISTS last_verification_link TEXT;
ALTER TABLE email_sync_configs ADD COLUMN IF NOT EXISTS last_verification_at TIMESTAMPTZ;

-- Enable Row Level Security (RLS)
ALTER TABLE email_sync_configs ENABLE ROW LEVEL SECURITY;

-- Policies using the standard is_account_member helper
DROP POLICY IF EXISTS email_sync_configs_select ON email_sync_configs;
DROP POLICY IF EXISTS email_sync_configs_insert ON email_sync_configs;
DROP POLICY IF EXISTS email_sync_configs_update ON email_sync_configs;
DROP POLICY IF EXISTS email_sync_configs_delete ON email_sync_configs;

CREATE POLICY email_sync_configs_select ON email_sync_configs FOR SELECT USING (is_account_member(account_id));
CREATE POLICY email_sync_configs_insert ON email_sync_configs FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY email_sync_configs_update ON email_sync_configs FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY email_sync_configs_delete ON email_sync_configs FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Trigger updated_at
DROP TRIGGER IF EXISTS set_updated_at ON email_sync_configs;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON email_sync_configs FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();


-- ============================================================
-- 060_create_email_sync_logs.sql
-- Create email_sync_logs table to track email lead sync successes and failures
-- ============================================================

CREATE TABLE IF NOT EXISTS email_sync_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sender TEXT,
  subject TEXT,
  extracted_name TEXT,
  extracted_phone TEXT,
  extracted_email TEXT,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'ignored')),
  error_message TEXT,
  body_preview TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable Row Level Security (RLS)
ALTER TABLE email_sync_logs ENABLE ROW LEVEL SECURITY;

-- Policies using the standard is_account_member helper
DROP POLICY IF EXISTS email_sync_logs_select ON email_sync_logs;
DROP POLICY IF EXISTS email_sync_logs_insert ON email_sync_logs;
DROP POLICY IF EXISTS email_sync_logs_delete ON email_sync_logs;

CREATE POLICY email_sync_logs_select ON email_sync_logs FOR SELECT USING (is_account_member(account_id));
CREATE POLICY email_sync_logs_insert ON email_sync_logs FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY email_sync_logs_delete ON email_sync_logs FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Index on account_id and created_at for fast retrieval in the UI settings panel log viewer
CREATE INDEX IF NOT EXISTS idx_email_sync_logs_account_created ON email_sync_logs(account_id, created_at DESC);

-- ============================================================
-- 065_add_theme_to_showcase_settings.sql — Add theme column
-- ============================================================
ALTER TABLE showcase_settings ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'violet';
COMMENT ON COLUMN showcase_settings.theme IS
  'Theme accent color used on the public property showcase portal. Supported values: violet, emerald, cobalt, amber, rose.';


-- ============================================================
-- 066_add_performance_indexes.sql — Performance optimization indexes
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_properties_account_published_status_created
  ON properties (account_id, is_published, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contacts_account_status_classification
  ON contacts (account_id, status, classification);

CREATE INDEX IF NOT EXISTS idx_contact_tags_ids
  ON contact_tags (contact_id, tag_id);

CREATE INDEX IF NOT EXISTS idx_contact_notes_contact_account
  ON contact_notes (contact_id, account_id);

-- ============================================================
-- 166_notification_preferences.sql — per-account notification channels
-- ============================================================

CREATE TABLE IF NOT EXISTS notification_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  whatsapp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (account_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_notification_preferences_account
  ON notification_preferences (account_id);

DROP TRIGGER IF EXISTS set_updated_at ON notification_preferences;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON notification_preferences
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_preferences_select ON notification_preferences;
CREATE POLICY notification_preferences_select ON notification_preferences
  FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS notification_preferences_write ON notification_preferences;
CREATE POLICY notification_preferences_write ON notification_preferences
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));






-- ============================================================
-- 167_property_price_per_sqft.sql
-- Rate quoted per Sq.Ft. during intake ("Price - 10500 per sqft").
-- `price` is derived from it once an area is known; keeping the rate
-- itself preserves what the owner actually quoted after the draft
-- session is cleared on confirm.
-- ============================================================

ALTER TABLE properties ADD COLUMN IF NOT EXISTS price_per_sqft NUMERIC;

-- ============================================================
-- 168_inventory_stats_rpc.sql + 208_inventory_stats_listing_party.sql
-- One scan for the inventory summary panel instead of five
-- count=exact round trips, plus the listing-party pill counts.
-- See the migrations for the rationale.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_properties_account_stats
  ON properties(account_id) INCLUDE (status, is_published);

DROP FUNCTION IF EXISTS public.inventory_stats(UUID);

CREATE FUNCTION public.inventory_stats(p_account_id UUID)
RETURNS TABLE (
  total BIGINT,
  published BIGINT,
  available BIGINT,
  sold_or_contract BIGINT,
  pending_review BIGINT,
  active_total BIGINT,
  direct BIGINT,
  agent_referred BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    count(*),
    count(*) FILTER (WHERE p.is_published),
    count(*) FILTER (WHERE p.status = 'Available'),
    count(*) FILTER (WHERE p.status IN ('Sold', 'Under Contract')),
    count(*) FILTER (WHERE p.status = 'Pending Review'),
    count(*) FILTER (WHERE p.status <> 'Archived'),
    count(*) FILTER (WHERE p.status <> 'Archived' AND p.listing_source = 'owner'),
    count(*) FILTER (WHERE p.status <> 'Archived' AND p.listing_source = 'agent')
  FROM properties p
  WHERE p.account_id = p_account_id
    AND is_account_member(p_account_id);
$$;

REVOKE ALL ON FUNCTION public.inventory_stats(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_stats(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.inventory_stats(UUID) TO authenticated;

-- ============================================================
-- 20261003124400_inventory_source_breakdown.sql
-- Listing counts grouped by status, showcase flag and
-- agent-referred, so the inventory tabs and listing-party pills
-- count the rows they list. See the migration for the rationale.
-- ============================================================

CREATE OR REPLACE FUNCTION public.inventory_source_breakdown(p_account_id UUID)
RETURNS TABLE (
  status TEXT,
  is_published BOOLEAN,
  agent_referred BOOLEAN,
  listings BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.status::TEXT,
    COALESCE(p.is_published, false),
    p.listing_source = 'agent',
    count(*)
  FROM properties p
  WHERE p.account_id = p_account_id
    AND is_account_member(p_account_id)
  GROUP BY 1, 2, 3;
$$;

REVOKE ALL ON FUNCTION public.inventory_source_breakdown(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_source_breakdown(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.inventory_source_breakdown(UUID) TO authenticated;

-- ============================================================
-- 20261003133000_inventory_attention_counts.sql
-- Available listings missing photos, a price or a map pin, per
-- listing party, for the Needs attention tile. See the migration.
-- ============================================================

CREATE OR REPLACE FUNCTION public.inventory_attention_counts(p_account_id UUID)
RETURNS TABLE (
  agent_referred BOOLEAN,
  listings BIGINT,
  no_photos BIGINT,
  no_price BIGINT,
  no_pin BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH flagged AS (
    SELECT
      p.listing_source = 'agent' AS agent_referred,
      COALESCE(cardinality(p.images), 0) = 0 AS no_photos,
      COALESCE(p.price, 0) = 0 AND COALESCE(p.rent_per_month, 0) = 0 AS no_price,
      p.latitude IS NULL AS no_pin
    FROM properties p
    WHERE p.account_id = p_account_id
      AND p.status = 'Available'
      AND is_account_member(p_account_id)
  )
  SELECT
    f.agent_referred,
    count(*) FILTER (WHERE f.no_photos OR f.no_price OR f.no_pin),
    count(*) FILTER (WHERE f.no_photos),
    count(*) FILTER (WHERE f.no_price),
    count(*) FILTER (WHERE f.no_pin)
  FROM flagged f
  GROUP BY f.agent_referred;
$$;

REVOKE ALL ON FUNCTION public.inventory_attention_counts(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_attention_counts(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.inventory_attention_counts(UUID) TO authenticated;

-- ============================================================
-- 169_dashboard_metrics_rpc.sql
-- Dashboard metric cards in one round trip instead of nine.
-- See the migration for the rationale.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_contacts_account_created
  ON contacts(account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_conversations_account_status_created
  ON conversations(account_id, status, is_archived, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_account_sender_created
  ON messages(account_id, sender_type, created_at);

CREATE OR REPLACE FUNCTION public.dashboard_metrics(
  p_account_id UUID,
  p_today_start TIMESTAMPTZ,
  p_yesterday_start TIMESTAMPTZ
)
RETURNS TABLE (
  open_conversations BIGINT,
  new_conversations_today BIGINT,
  new_conversations_yesterday BIGINT,
  new_contacts_today BIGINT,
  new_contacts_yesterday BIGINT,
  open_deals_count BIGINT,
  open_deals_value NUMERIC,
  messages_today BIGINT,
  messages_yesterday BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (SELECT count(*) FROM conversations c
      WHERE c.account_id = p_account_id
        AND c.status = 'open' AND c.is_archived = false),
    (SELECT count(*) FROM conversations c
      WHERE c.account_id = p_account_id
        AND c.status = 'open' AND c.is_archived = false
        AND c.created_at >= p_today_start),
    (SELECT count(*) FROM conversations c
      WHERE c.account_id = p_account_id
        AND c.status = 'open' AND c.is_archived = false
        AND c.created_at >= p_yesterday_start
        AND c.created_at < p_today_start),
    (SELECT count(*) FROM contacts ct
      WHERE ct.account_id = p_account_id
        AND ct.created_at >= p_today_start
        AND NOT EXISTS (
          SELECT 1 FROM conversations c
          WHERE c.contact_id = ct.id AND c.is_archived = true
        )),
    (SELECT count(*) FROM contacts ct
      WHERE ct.account_id = p_account_id
        AND ct.created_at >= p_yesterday_start
        AND ct.created_at < p_today_start
        AND NOT EXISTS (
          SELECT 1 FROM conversations c
          WHERE c.contact_id = ct.id AND c.is_archived = true
        )),
    (SELECT count(*) FROM deals d
      WHERE d.account_id = p_account_id AND d.status = 'open'),
    (SELECT COALESCE(SUM(COALESCE(d.brokerage_amount, COALESCE(d.value, 0) * 0.02)), 0)
       FROM deals d
      WHERE d.account_id = p_account_id AND d.status = 'open'),
    (SELECT count(*) FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.account_id = p_account_id
        AND m.sender_type = 'agent'
        AND c.is_archived = false
        AND m.created_at >= p_today_start),
    (SELECT count(*) FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.account_id = p_account_id
        AND m.sender_type = 'agent'
        AND c.is_archived = false
        AND m.created_at >= p_yesterday_start
        AND m.created_at < p_today_start)
  WHERE is_account_member(p_account_id);
$$;

REVOKE ALL ON FUNCTION public.dashboard_metrics(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dashboard_metrics(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
GRANT EXECUTE ON FUNCTION public.dashboard_metrics(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

-- ============================================================
-- 170_dashboard_aggregates_rpc.sql
-- Stop shipping raw message and deal rows to the browser so the
-- dashboard can aggregate them in JavaScript.
--
-- Three loaders in src/lib/dashboard/queries.ts each pulled an
-- unbounded row set over the wire:
--
--   loadConversationsSeries — every message in the selected range
--     (7/30/90 days), to count them per day.
--   loadResponseTime — every message in the last 14 days, to pair
--     each first-inbound with the first outbound that followed it.
--   loadPipelineDonut — every open deal, to group by stage and sum.
--
-- None of them had a LIMIT, so the payload grew linearly with account
-- activity. Postgres can do all three in the database and return tens
-- of rows instead of tens of thousands.
--
-- Note on time zones: the chart buckets by the VIEWER's local day
-- (localDayKey uses getFullYear/getMonth/getDate), so the series
-- function takes an IANA zone and truncates in it. Bucketing in UTC
-- would silently shift every bar for anyone outside UTC.
-- ============================================================

-- Incoming/outgoing message counts per local day.
CREATE OR REPLACE FUNCTION public.dashboard_conversations_series(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_time_zone TEXT
)
RETURNS TABLE (
  day DATE,
  incoming BIGINT,
  outgoing BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (m.created_at AT TIME ZONE p_time_zone)::date AS day,
    count(*) FILTER (WHERE m.sender_type = 'customer'),
    -- agent + bot both count as outgoing, matching the JS
    count(*) FILTER (WHERE m.sender_type <> 'customer')
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE m.account_id = p_account_id
    AND c.is_archived = false
    AND m.created_at >= p_start
    AND is_account_member(p_account_id)
  GROUP BY 1
  ORDER BY 1;
$$;

COMMENT ON FUNCTION public.dashboard_conversations_series(UUID, TIMESTAMPTZ, TEXT) IS
  'Per-local-day incoming/outgoing message counts. Replaces fetching every message in the range to bucket client-side.';

-- Open deals per pipeline stage: count and brokerage total, using the
-- same COALESCE(brokerage_amount, value * 0.02) fallback the JS used.
-- Empty stages are dropped here rather than filtered afterwards.
CREATE OR REPLACE FUNCTION public.dashboard_pipeline_donut(p_account_id UUID)
RETURNS TABLE (
  stage_id UUID,
  stage_name TEXT,
  stage_color TEXT,
  deal_count BIGINT,
  total_value NUMERIC
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    s.id,
    s.name,
    COALESCE(NULLIF(s.color, ''), '#64748b'),
    count(d.id),
    COALESCE(SUM(COALESCE(d.brokerage_amount, COALESCE(d.value, 0) * 0.02)), 0)
  FROM pipeline_stages s
  -- pipeline_stages carries no account_id of its own; it is scoped
  -- through its parent pipeline (migration 001 + 017).
  JOIN pipelines pl
    ON pl.id = s.pipeline_id
   AND pl.account_id = p_account_id
  JOIN deals d
    ON d.stage_id = s.id
   AND d.status = 'open'
   AND d.account_id = p_account_id
  WHERE is_account_member(p_account_id)
  GROUP BY s.id, s.name, s.color, s.position
  HAVING count(d.id) > 0
  ORDER BY s.position;
$$;

COMMENT ON FUNCTION public.dashboard_pipeline_donut(UUID) IS
  'Open-deal count and brokerage total per pipeline stage. Replaces fetching every open deal to group client-side.';

-- First-inbound → first-following-outbound pairs, one per unreplied
-- customer run, mirroring the walk the JS used to do over every
-- message. `out_seq` counts outbound messages up to and including each
-- row, so all customer messages waiting on the same reply share a
-- block, and the outbound that answers them is the sole member of the
-- next block. Returning pairs rather than raw messages keeps the
-- caller's day-of-week and this-week/last-week bucketing untouched —
-- that still has to happen in the viewer's local time.
CREATE OR REPLACE FUNCTION public.dashboard_response_samples(
  p_account_id UUID,
  p_start TIMESTAMPTZ
)
RETURNS TABLE (
  customer_at TIMESTAMPTZ,
  response_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ordered AS (
    SELECT
      m.conversation_id,
      m.sender_type,
      m.created_at,
      SUM(CASE WHEN m.sender_type <> 'customer' THEN 1 ELSE 0 END) OVER (
        PARTITION BY m.conversation_id
        ORDER BY m.created_at
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS out_seq
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.account_id = p_account_id
      AND c.is_archived = false
      AND m.created_at >= p_start
      AND is_account_member(p_account_id)
  ),
  waiting AS (
    SELECT conversation_id, out_seq AS blk, MIN(created_at) AS customer_at
    FROM ordered
    WHERE sender_type = 'customer'
    GROUP BY conversation_id, out_seq
  ),
  replies AS (
    SELECT conversation_id, out_seq AS blk, MIN(created_at) AS response_at
    FROM ordered
    WHERE sender_type <> 'customer'
    GROUP BY conversation_id, out_seq
  )
  SELECT w.customer_at, r.response_at
  FROM waiting w
  JOIN replies r
    ON r.conversation_id = w.conversation_id
   AND r.blk = w.blk + 1
  WHERE r.response_at >= w.customer_at;
$$;

COMMENT ON FUNCTION public.dashboard_response_samples(UUID, TIMESTAMPTZ) IS
  'Paired first-inbound/first-reply timestamps for response-time stats. Replaces fetching 14 days of messages to pair client-side.';

REVOKE ALL ON FUNCTION public.dashboard_conversations_series(UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dashboard_pipeline_donut(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dashboard_response_samples(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_conversations_series(UUID, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_pipeline_donut(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_response_samples(UUID, TIMESTAMPTZ) TO authenticated;

-- ============================================================
-- 171_whatsapp_reply_bridges.sql
-- Maps an agent-facing WhatsApp ping back to the lead thread it is
-- about, so a quote-reply to the ping reaches the lead. See the
-- migration for the rationale.
-- ============================================================

CREATE TABLE IF NOT EXISTS whatsapp_reply_bridges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  agent_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agent_phone TEXT NOT NULL,
  notification_message_id TEXT NOT NULL UNIQUE,
  target_conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  target_contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  last_agent_reply_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reply_bridges_conversation
  ON whatsapp_reply_bridges (target_conversation_id, last_agent_reply_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_reply_bridges_account_created
  ON whatsapp_reply_bridges (account_id, created_at);

ALTER TABLE whatsapp_reply_bridges ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_whatsapp_reply_bridges_updated_at ON whatsapp_reply_bridges;
CREATE TRIGGER set_whatsapp_reply_bridges_updated_at BEFORE UPDATE ON whatsapp_reply_bridges
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS whatsapp_reply_bridges_select ON whatsapp_reply_bridges;
CREATE POLICY whatsapp_reply_bridges_select ON whatsapp_reply_bridges FOR SELECT USING (
  is_account_member(account_id)
);

-- ============================================================
-- 179_property_unit_details.sql
-- Unit details the listing portals mark mandatory but the Engine
-- didn't model: furnishing, floor number, total floors and
-- balconies. The portal post kit sends these real values instead
-- of review-and-fix defaults.
-- ============================================================

ALTER TABLE properties ADD COLUMN IF NOT EXISTS furnishing TEXT;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS floor_number INTEGER;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS total_floors INTEGER;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS balconies INTEGER;

-- ============================================================
-- 206_property_flooring_power_backup.sql
-- Two more unit details the listing portals ask for on their
-- amenities step and the Engine didn't model: flooring type and
-- power backup. The portal post kit sends these real values
-- instead of leaving the chips for the agent to click by hand.
-- ============================================================

ALTER TABLE properties ADD COLUMN IF NOT EXISTS flooring TEXT;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS power_backup TEXT;

-- ============================================================
-- 207_restore_realtime_publication.sql
-- Realtime publication membership. This file is the setup path for
-- a fresh project and never carried these ADD TABLE statements
-- (they live in 001 / 009 / 010 / 090, which predate this file), so
-- a database built from it alone came up with an empty
-- supabase_realtime and no live inbox, credit or flow updates.
-- ============================================================

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'messages',
    'conversations',
    'message_reactions',
    'flow_runs',
    'credit_wallets',
    'notifications'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM pg_tables
      WHERE schemaname = 'public' AND tablename = t
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- ============================================================
-- 209_realtime_publication_status_rpc.sql
-- Lets the app read supabase_realtime's membership (PostgREST cannot
-- select from a system catalog), so the realtime-publication-check
-- cron can tell when replication has silently gone missing.
-- ============================================================

CREATE OR REPLACE FUNCTION public.realtime_publication_tables()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(tablename ORDER BY tablename), ARRAY[]::TEXT[])
  FROM pg_publication_tables
  WHERE pubname = 'supabase_realtime'
    AND schemaname = 'public';
$$;

REVOKE ALL ON FUNCTION public.realtime_publication_tables() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.realtime_publication_tables() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.realtime_publication_tables() TO service_role;
-- Add SEO fields and slug to agency_articles
ALTER TABLE agency_articles
ADD COLUMN slug TEXT,
ADD COLUMN meta_title TEXT,
ADD COLUMN meta_description TEXT;

-- Add SEO fields, slug, and content to agency_services
ALTER TABLE agency_services
ADD COLUMN slug TEXT,
ADD COLUMN meta_title TEXT,
ADD COLUMN meta_description TEXT,
ADD COLUMN content TEXT;

-- For existing rows, we could backfill slugs based on title, but since it's a new feature and there might be no rows or just testing rows, 
-- we'll just allow it. We want to add a UNIQUE constraint on (account_id, slug) to avoid conflicts for the URL path.
-- But first we need to handle existing rows with NULL slugs.
-- Generate a random slug for existing rows just to satisfy a unique constraint if we added NOT NULL, but we'll keep them nullable for now.
-- However, the unique constraint should ignore NULLs or we can just apply it. In postgres, UNIQUE ignores NULLs.

ALTER TABLE agency_articles
ADD CONSTRAINT agency_articles_account_id_slug_key UNIQUE (account_id, slug);

ALTER TABLE agency_services
ADD CONSTRAINT agency_services_account_id_slug_key UNIQUE (account_id, slug);

-- Personal agent showcase presentation preferences.
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS showcase_style TEXT NOT NULL DEFAULT 'gallery',
  ADD COLUMN IF NOT EXISTS showcase_3d_enabled BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_showcase_style_check'
      AND conrelid = 'profiles'::regclass
  ) THEN
    ALTER TABLE profiles
      ADD CONSTRAINT profiles_showcase_style_check
      CHECK (showcase_style IN ('spotlight', 'editorial', 'gallery', 'signature'));
  END IF;
END $$;

-- Company showcase presentation preferences.
ALTER TABLE public.showcase_settings
  ADD COLUMN IF NOT EXISTS showcase_style TEXT NOT NULL DEFAULT 'gallery',
  ADD COLUMN IF NOT EXISTS showcase_3d_enabled BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'showcase_settings_showcase_style_check'
      AND conrelid = 'public.showcase_settings'::regclass
  ) THEN
    ALTER TABLE public.showcase_settings
      ADD CONSTRAINT showcase_settings_showcase_style_check
      CHECK (showcase_style IN ('spotlight', 'editorial', 'gallery', 'signature'));
  END IF;
END $$;

COMMENT ON COLUMN public.showcase_settings.showcase_style IS
  'Presentation style used by the company showcase page.';
COMMENT ON COLUMN public.showcase_settings.showcase_3d_enabled IS
  'Enables responsive depth and flip transitions on the company showcase page.';

CREATE OR REPLACE FUNCTION sync_deal_brokerage_paid_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  target_stage_name TEXT;
BEGIN
  SELECT LOWER(TRIM(name))
  INTO target_stage_name
  FROM pipeline_stages
  WHERE id = NEW.stage_id;

  IF target_stage_name = 'brokerage paid' THEN
    NEW.brokerage_paid_at = COALESCE(NEW.brokerage_paid_at, NOW());
  ELSIF TG_OP = 'UPDATE' AND NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    NEW.brokerage_paid_at = NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_deal_brokerage_paid_at_trigger ON deals;
CREATE TRIGGER sync_deal_brokerage_paid_at_trigger
  BEFORE INSERT OR UPDATE OF stage_id ON deals
  FOR EACH ROW
  EXECUTE FUNCTION sync_deal_brokerage_paid_at();

-- WhatsApp error 131049: recipient-level Marketing suppression and
-- structured delivery failures (migration 20260919150000).
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS whatsapp_marketing_suppressed_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS whatsapp_marketing_suppression_code INTEGER;

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS error_code INTEGER,
  ADD COLUMN IF NOT EXISTS error_info TEXT,
  ADD COLUMN IF NOT EXISTS retry_after TIMESTAMPTZ;

COMMENT ON COLUMN public.contacts.whatsapp_marketing_suppressed_until IS
  'Marketing-template cooldown after Meta error 131049; cleared by an inbound message.';
COMMENT ON COLUMN public.messages.error_code IS
  'Meta delivery error code, stored separately from content_text.';
COMMENT ON COLUMN public.messages.retry_after IS
  'Earliest safe manual retry time for a temporary delivery failure.';
