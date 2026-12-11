import type { SupabaseClient } from '@supabase/supabase-js';

import {
  AccountArchivedError,
  ForbiddenError,
  UnauthorizedError,
} from '@/lib/auth/account';
import type { ApiKeyContext } from '@/lib/auth/api-keys';
import {
  ACCESS_TOKEN_PREFIX,
  OAUTH_SCOPES,
  hashSecret,
  type OAuthScope,
} from '@/lib/auth/oauth/tokens';
import { hasMinRole, isAccountRole } from '@/lib/auth/roles';
import { supabaseAdmin } from '@/lib/supabase/admin';

const LAST_USED_THROTTLE_MS = 60_000;

type One<T> = T | T[] | null;

function one<T>(value: One<T> | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

interface AccessTokenRow {
  account_id: string;
  access_expires_at: string;
  grant: One<{
    id: string;
    account_id: string;
    user_id: string;
    scopes: string[] | null;
    revoked_at: string | null;
    last_used_at: string | null;
    client: One<{ client_name: string }>;
  }>;
  account: One<{ id: string; name: string; status: string | null }>;
}

export function isOAuthAccessToken(secret: string): boolean {
  return secret.startsWith(ACCESS_TOKEN_PREFIX);
}

export async function resolveOAuthAccessToken(
  secret: string
): Promise<ApiKeyContext> {
  if (!isOAuthAccessToken(secret)) {
    throw new UnauthorizedError('Invalid access token');
  }

  const db = supabaseAdmin();
  const { data, error } = await db
    .from('oauth_tokens')
    .select(
      'account_id, access_expires_at, grant:oauth_grants!inner(id, account_id, user_id, scopes, revoked_at, last_used_at, client:oauth_clients!inner(client_name)), account:accounts!inner(id, name, status)'
    )
    .eq('access_token_hash', hashSecret(secret))
    .maybeSingle<AccessTokenRow>();

  if (error) {
    console.error('[resolveOAuthAccessToken] lookup error:', error);
    throw new UnauthorizedError('Could not verify access token');
  }

  const grant = one(data?.grant);
  const account = one(data?.account);
  if (
    !data ||
    !grant ||
    !account ||
    grant.revoked_at ||
    grant.account_id !== data.account_id ||
    new Date(data.access_expires_at).getTime() <= Date.now()
  ) {
    throw new UnauthorizedError('Access token is invalid or has expired');
  }
  if (account.status === 'archived') {
    throw new AccountArchivedError();
  }

  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('account_role, is_read_only')
    .eq('user_id', grant.user_id)
    .eq('account_id', data.account_id)
    .maybeSingle<{ account_role: string; is_read_only: boolean | null }>();

  if (profileError) {
    console.error('[resolveOAuthAccessToken] profile error:', profileError);
    throw new UnauthorizedError('Could not verify access token');
  }
  if (
    !profile ||
    !isAccountRole(profile.account_role) ||
    !hasMinRole(profile.account_role, 'admin')
  ) {
    throw new UnauthorizedError(
      'The member who connected this app is no longer an admin of the workspace'
    );
  }

  const scopes = (grant.scopes ?? []).filter(
    (scope): scope is OAuthScope =>
      (OAUTH_SCOPES as readonly string[]).includes(scope) &&
      !(scope === 'write' && profile.is_read_only)
  );
  if (scopes.length === 0) {
    throw new ForbiddenError('Access token has no scopes');
  }

  void touchLastUsed(db, grant.id, grant.last_used_at);

  return {
    db,
    accountId: data.account_id,
    keyId: grant.id,
    keyName: one(grant.client)?.client_name ?? 'Connected app',
    scopes,
    account: { id: account.id, name: account.name },
    createdByUserId: grant.user_id,
  };
}

async function touchLastUsed(
  db: SupabaseClient,
  grantId: string,
  lastUsedAt: string | null
): Promise<void> {
  if (
    lastUsedAt &&
    Date.now() - new Date(lastUsedAt).getTime() < LAST_USED_THROTTLE_MS
  ) {
    return;
  }
  const { error } = await db
    .from('oauth_grants')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', grantId);
  if (error) console.error('[resolveOAuthAccessToken] touch error:', error);
}
