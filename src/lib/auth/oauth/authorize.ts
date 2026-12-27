import type { SupabaseClient } from '@supabase/supabase-js';

import {
  findClient,
  matchRedirectUri,
  type OAuthClient,
} from '@/lib/auth/oauth/clients';
import { MCP_PATH } from '@/lib/auth/oauth/metadata';
import {
  AUTHORIZATION_CODE_PREFIX,
  AUTHORIZATION_CODE_TTL_SECONDS,
  expiresAt,
  isPkceChallenge,
  mintSecret,
  parseScopes,
  type OAuthScope,
} from '@/lib/auth/oauth/tokens';

const MAX_STATE_LENGTH = 2000;

export const AUTHORIZE_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method',
  'resource',
] as const;

export type AuthorizeParams = Partial<
  Record<(typeof AUTHORIZE_PARAMS)[number], string>
>;

export interface AuthorizeRequest {
  client: OAuthClient;
  redirectUri: string;
  scopes: OAuthScope[];
  state: string | null;
  codeChallenge: string;
  resource: string | null;
}

export type AuthorizeValidation =
  | { kind: 'ok'; request: AuthorizeRequest }
  | { kind: 'invalid'; message: string };

export function pickAuthorizeParams(
  source: Record<string, unknown>
): AuthorizeParams {
  const params: AuthorizeParams = {};
  for (const key of AUTHORIZE_PARAMS) {
    const value = source[key];
    if (typeof value === 'string' && value.length > 0) params[key] = value;
  }
  return params;
}

export function authorizeRedirect(
  redirectUri: string,
  origin: string,
  state: string | null,
  values: Record<string, string>
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) {
    url.searchParams.set(key, value);
  }
  if (state) url.searchParams.set('state', state);
  url.searchParams.set('iss', origin);
  return url.toString();
}

function resourceMatches(resource: string, origin: string): boolean {
  try {
    const url = new URL(resource);
    return (
      url.origin === origin &&
      (url.pathname === MCP_PATH || url.pathname === '/' || url.pathname === '')
    );
  } catch {
    return false;
  }
}

export async function validateAuthorizeRequest(
  db: SupabaseClient,
  params: AuthorizeParams,
  origin: string
): Promise<AuthorizeValidation> {
  const client = await findClient(db, params.client_id);
  if (!client) {
    return {
      kind: 'invalid',
      message:
        'This app is not registered with ConvoReal. Remove the connector in the app and add it again.',
    };
  }

  const redirectUri = params.redirect_uri;
  if (!redirectUri || !matchRedirectUri(client.redirect_uris, redirectUri)) {
    return {
      kind: 'invalid',
      message:
        'The return address this app sent does not match the one it registered, so the request was stopped.',
    };
  }

  if (params.state && params.state.length > MAX_STATE_LENGTH) {
    return {
      kind: 'invalid',
      message:
        'This app sent a state value that is too long, so the request was stopped.',
    };
  }
  const state = params.state ?? null;
  const fail = (message: string): AuthorizeValidation => ({
    kind: 'invalid',
    message,
  });

  if (params.response_type !== 'code') {
    return fail(
      'This app asked for a sign-in type ConvoReal does not support (response_type must be code).'
    );
  }
  if (
    params.code_challenge_method !== 'S256' ||
    !params.code_challenge ||
    !isPkceChallenge(params.code_challenge)
  ) {
    return fail(
      'This app did not send a PKCE S256 code_challenge, so the request was stopped.'
    );
  }
  if (params.resource && !resourceMatches(params.resource, origin)) {
    return fail(
      'This app asked for access to a resource that is not the ConvoReal MCP URL.'
    );
  }

  return {
    kind: 'ok',
    request: {
      client,
      redirectUri,
      scopes: parseScopes(params.scope),
      state,
      codeChallenge: params.code_challenge,
      resource: params.resource ?? null,
    },
  };
}

export interface CodeSubject {
  accountId: string;
  userId: string;
  scopes: OAuthScope[];
}

export async function issueAuthorizationCode(
  db: SupabaseClient,
  request: AuthorizeRequest,
  subject: CodeSubject
): Promise<string | null> {
  const code = mintSecret(AUTHORIZATION_CODE_PREFIX);

  const { error } = await db.from('oauth_authorization_codes').insert({
    code_hash: code.hash,
    account_id: subject.accountId,
    user_id: subject.userId,
    client_id: request.client.id,
    redirect_uri: request.redirectUri,
    scopes: subject.scopes,
    code_challenge: request.codeChallenge,
    resource: request.resource,
    expires_at: expiresAt(AUTHORIZATION_CODE_TTL_SECONDS),
  });

  if (error) {
    console.error('[oauth] authorization code insert failed:', error);
    return null;
  }
  return code.secret;
}
