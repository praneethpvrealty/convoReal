import type { SupabaseClient } from '@supabase/supabase-js';

import type { OAuthClient } from '@/lib/auth/oauth/clients';
import { hasMinRole, isAccountRole } from '@/lib/auth/roles';
import {
  ACCESS_TOKEN_PREFIX,
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_REUSE_GRACE_MS,
  REFRESH_TOKEN_PREFIX,
  REFRESH_TOKEN_TTL_SECONDS,
  expiresAt,
  hashSecret,
  mintSecret,
  verifyPkce,
  type OAuthScope,
} from '@/lib/auth/oauth/tokens';

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export type TokenResult =
  | { ok: true; body: TokenResponse }
  | { ok: false; error: string; description: string; status?: number };

const INVALID_GRANT = (description: string): TokenResult => ({
  ok: false,
  error: 'invalid_grant',
  description,
});

const SERVER_ERROR: TokenResult = {
  ok: false,
  error: 'server_error',
  description: 'The token could not be issued. Try again.',
  status: 500,
};

interface CodeRow {
  code_hash: string;
  account_id: string;
  user_id: string;
  client_id: string;
  redirect_uri: string;
  scopes: OAuthScope[];
  code_challenge: string;
  resource: string | null;
  grant_id: string | null;
  expires_at: string;
  used_at: string | null;
}

const CODE_COLUMNS =
  'code_hash, account_id, user_id, client_id, redirect_uri, scopes, code_challenge, resource, grant_id, expires_at, used_at';

async function revokeGrant(db: SupabaseClient, grantId: string): Promise<void> {
  const { error } = await db
    .from('oauth_grants')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', grantId)
    .is('revoked_at', null);
  if (error) console.error('[oauth] grant revoke failed:', error);
}

async function issueTokenPair(
  db: SupabaseClient,
  grant: { id: string; account_id: string; scopes: OAuthScope[] }
): Promise<TokenResult> {
  const access = mintSecret(ACCESS_TOKEN_PREFIX);
  const refresh = mintSecret(REFRESH_TOKEN_PREFIX);

  const { error } = await db.from('oauth_tokens').insert({
    account_id: grant.account_id,
    grant_id: grant.id,
    access_token_hash: access.hash,
    access_expires_at: expiresAt(ACCESS_TOKEN_TTL_SECONDS),
    refresh_token_hash: refresh.hash,
    refresh_expires_at: expiresAt(REFRESH_TOKEN_TTL_SECONDS),
  });
  if (error) {
    console.error('[oauth] token insert failed:', error);
    return SERVER_ERROR;
  }

  return {
    ok: true,
    body: {
      access_token: access.secret,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refresh.secret,
      scope: grant.scopes.join(' '),
    },
  };
}

export interface CodeExchange {
  code: string | null;
  redirectUri: string | null;
  codeVerifier: string | null;
}

export async function exchangeAuthorizationCode(
  db: SupabaseClient,
  client: OAuthClient,
  input: CodeExchange
): Promise<TokenResult> {
  if (!input.code || !input.codeVerifier || !input.redirectUri) {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'code, redirect_uri and code_verifier are required.',
    };
  }

  const codeHash = hashSecret(input.code);
  const now = new Date().toISOString();

  const { data: code, error } = await db
    .from('oauth_authorization_codes')
    .update({ used_at: now })
    .eq('code_hash', codeHash)
    .eq('client_id', client.id)
    .is('used_at', null)
    .gt('expires_at', now)
    .select(CODE_COLUMNS)
    .maybeSingle<CodeRow>();

  if (error) {
    console.error('[oauth] code consume failed:', error);
    return SERVER_ERROR;
  }

  if (!code) {
    const { data: spent } = await db
      .from('oauth_authorization_codes')
      .select('grant_id, used_at')
      .eq('code_hash', codeHash)
      .eq('client_id', client.id)
      .maybeSingle<{ grant_id: string | null; used_at: string | null }>();
    if (spent?.used_at && spent.grant_id) {
      await revokeGrant(db, spent.grant_id);
    }
    return INVALID_GRANT('The authorization code is invalid or has expired.');
  }

  if (
    code.redirect_uri !== input.redirectUri ||
    !verifyPkce(input.codeVerifier, code.code_challenge)
  ) {
    return INVALID_GRANT('redirect_uri or code_verifier does not match.');
  }

  const { data: grant, error: grantError } = await db
    .from('oauth_grants')
    .insert({
      account_id: code.account_id,
      user_id: code.user_id,
      client_id: client.id,
      scopes: code.scopes,
      resource: code.resource,
    })
    .select('id, account_id, scopes')
    .single<{ id: string; account_id: string; scopes: OAuthScope[] }>();

  if (grantError || !grant) {
    console.error('[oauth] grant insert failed:', grantError);
    return SERVER_ERROR;
  }

  const { error: linkError } = await db
    .from('oauth_authorization_codes')
    .update({ grant_id: grant.id })
    .eq('code_hash', codeHash);
  if (linkError) console.error('[oauth] code link failed:', linkError);

  return issueTokenPair(db, grant);
}

interface RefreshRow {
  id: string;
  rotated_at: string | null;
  refresh_expires_at: string;
  grant: RefreshGrant | RefreshGrant[] | null;
}

interface RefreshGrant {
  id: string;
  account_id: string;
  user_id: string;
  client_id: string;
  scopes: OAuthScope[];
  revoked_at: string | null;
}

export async function refreshTokens(
  db: SupabaseClient,
  client: OAuthClient,
  refreshToken: string | null
): Promise<TokenResult> {
  if (!refreshToken) {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'refresh_token is required.',
    };
  }

  const refreshHash = hashSecret(refreshToken);
  const { data: row, error } = await db
    .from('oauth_tokens')
    .select(
      'id, rotated_at, refresh_expires_at, grant:oauth_grants!inner(id, account_id, user_id, client_id, scopes, revoked_at)'
    )
    .eq('refresh_token_hash', refreshHash)
    .maybeSingle<RefreshRow>();

  if (error) {
    console.error('[oauth] refresh lookup failed:', error);
    return SERVER_ERROR;
  }

  const grant = Array.isArray(row?.grant) ? row?.grant[0] : row?.grant;
  const invalid = INVALID_GRANT('The refresh token is invalid or has expired.');
  if (!row || !grant || grant.client_id !== client.id || grant.revoked_at) {
    return invalid;
  }

  const now = Date.now();
  if (row.rotated_at) {
    if (now - new Date(row.rotated_at).getTime() > REFRESH_REUSE_GRACE_MS) {
      await revokeGrant(db, grant.id);
    }
    return invalid;
  }
  if (new Date(row.refresh_expires_at).getTime() <= now) return invalid;

  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('account_role')
    .eq('user_id', grant.user_id)
    .eq('account_id', grant.account_id)
    .maybeSingle<{ account_role: string }>();

  if (profileError) {
    console.error('[oauth] refresh profile lookup failed:', profileError);
    return SERVER_ERROR;
  }
  if (
    !profile ||
    !isAccountRole(profile.account_role) ||
    !hasMinRole(profile.account_role, 'admin')
  ) {
    return INVALID_GRANT(
      'The member who connected this app is no longer an admin of the workspace.'
    );
  }

  const { data: rotated, error: rotateError } = await db
    .from('oauth_tokens')
    .update({ rotated_at: new Date(now).toISOString() })
    .eq('id', row.id)
    .is('rotated_at', null)
    .select('id')
    .maybeSingle<{ id: string }>();

  if (rotateError) {
    console.error('[oauth] refresh rotate failed:', rotateError);
    return SERVER_ERROR;
  }
  if (!rotated) return invalid;

  const { error: pruneError } = await db
    .from('oauth_tokens')
    .delete()
    .eq('grant_id', grant.id)
    .lt('refresh_expires_at', new Date(now).toISOString());
  if (pruneError) console.error('[oauth] token prune failed:', pruneError);

  return issueTokenPair(db, grant);
}

export async function revokeToken(
  db: SupabaseClient,
  client: OAuthClient,
  token: string | null
): Promise<void> {
  if (!token) return;
  const hash = hashSecret(token);

  const { data } = await db
    .from('oauth_tokens')
    .select('grant:oauth_grants!inner(id, client_id)')
    .or(`access_token_hash.eq.${hash},refresh_token_hash.eq.${hash}`)
    .maybeSingle<{
      grant:
        | { id: string; client_id: string }
        | { id: string; client_id: string }[]
        | null;
    }>();

  const grant = Array.isArray(data?.grant) ? data?.grant[0] : data?.grant;
  if (grant && grant.client_id === client.id) await revokeGrant(db, grant.id);
}
