CREATE TABLE IF NOT EXISTS oauth_clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name TEXT NOT NULL,
  redirect_uris TEXT[] NOT NULL
    CHECK (array_length(redirect_uris, 1) BETWEEN 1 AND 10),
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none'
    CHECK (token_endpoint_auth_method IN ('none', 'client_secret_post', 'client_secret_basic')),
  client_secret_hash TEXT,
  client_uri TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON oauth_clients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE oauth_clients ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE oauth_clients IS
  'OAuth clients registered through dynamic client registration (RFC 7591) by MCP clients such as Claude. Platform-level: a client registers before any account is involved, so there is no account_id. RLS is on with no policy; only the service role reads or writes it.';

CREATE TABLE IF NOT EXISTS oauth_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['read']::TEXT[]
    CHECK (scopes <@ ARRAY['read', 'write']::TEXT[] AND array_length(scopes, 1) >= 1),
  resource TEXT,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_grants_account
  ON oauth_grants (account_id, created_at DESC);

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON oauth_grants
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE oauth_grants ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'oauth_grants'
      AND policyname = 'oauth_grants_select'
  ) THEN
    CREATE POLICY oauth_grants_select ON oauth_grants FOR SELECT USING (
      is_account_member(account_id, 'admin')
    );
  END IF;
END $$;

COMMENT ON TABLE oauth_grants IS
  'One row per app an admin connected to the workspace through OAuth (the remote MCP connector). Revoking the row kills every token issued under it. Written only by the service role, from /api/oauth/*.';

CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
  code_hash TEXT PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  scopes TEXT[] NOT NULL
    CHECK (scopes <@ ARRAY['read', 'write']::TEXT[] AND array_length(scopes, 1) >= 1),
  code_challenge TEXT NOT NULL,
  resource TEXT,
  grant_id UUID REFERENCES oauth_grants(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_authorization_codes_expiry
  ON oauth_authorization_codes (expires_at);

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON oauth_authorization_codes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE oauth_authorization_codes ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE oauth_authorization_codes IS
  'Single-use OAuth authorization codes, stored as SHA-256 digests and bound to a PKCE challenge. Five-minute lifetime. RLS is on with no policy; only the service role reads or writes it.';

CREATE TABLE IF NOT EXISTS oauth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  grant_id UUID NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  access_token_hash TEXT NOT NULL UNIQUE,
  access_expires_at TIMESTAMPTZ NOT NULL,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at TIMESTAMPTZ NOT NULL,
  rotated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_grant ON oauth_tokens (grant_id);

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON oauth_tokens
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE oauth_tokens ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE oauth_tokens IS
  'Access and refresh token pairs issued under an oauth_grants row, stored as SHA-256 digests. A refresh rotates the pair: the old row is stamped rotated_at and a new row is inserted. RLS is on with no policy; only the service role reads or writes it.';
