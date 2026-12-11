import type { SupabaseClient } from '@supabase/supabase-js';

import {
  CLIENT_SECRET_PREFIX,
  hashSecret,
  mintSecret,
  safeEqual,
} from '@/lib/auth/oauth/tokens';

export type TokenEndpointAuthMethod =
  'none' | 'client_secret_post' | 'client_secret_basic';

const AUTH_METHODS: readonly TokenEndpointAuthMethod[] = [
  'none',
  'client_secret_post',
  'client_secret_basic',
];

const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2000;
const MAX_NAME_LENGTH = 120;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface OAuthClient {
  id: string;
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: TokenEndpointAuthMethod;
  client_secret_hash: string | null;
  client_uri: string | null;
}

export const CLIENT_COLUMNS =
  'id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash, client_uri';

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLoopback(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

export function isAllowedRedirectUri(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URI_LENGTH) return false;
  const url = parseUrl(value);
  if (!url || url.hash || url.username || url.password) return false;
  return url.protocol === 'https:' || isLoopback(url);
}

export function matchRedirectUri(
  registered: readonly string[],
  presented: string
): boolean {
  if (!isAllowedRedirectUri(presented)) return false;
  if (registered.includes(presented)) return true;

  const candidate = parseUrl(presented);
  if (!candidate || !isLoopback(candidate)) return false;

  return registered.some((entry) => {
    const url = parseUrl(entry);
    return (
      url !== null &&
      isLoopback(url) &&
      url.hostname === candidate.hostname &&
      url.pathname === candidate.pathname &&
      url.search === candidate.search
    );
  });
}

export interface ClientRegistration {
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: TokenEndpointAuthMethod;
  client_uri: string | null;
}

export type RegistrationResult =
  | { ok: true; value: ClientRegistration }
  | { ok: false; error: string; description: string };

export function parseRegistration(body: unknown): RegistrationResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return {
      ok: false,
      error: 'invalid_client_metadata',
      description: 'The request body must be a JSON object.',
    };
  }
  const input = body as Record<string, unknown>;

  const uris = input.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > MAX_REDIRECT_URIS ||
    !uris.every(isAllowedRedirectUri)
  ) {
    return {
      ok: false,
      error: 'invalid_redirect_uri',
      description:
        'redirect_uris must list 1 to 10 URIs, each https or http on localhost, with no fragment.',
    };
  }

  const method = input.token_endpoint_auth_method ?? 'none';
  if (!AUTH_METHODS.includes(method as TokenEndpointAuthMethod)) {
    return {
      ok: false,
      error: 'invalid_client_metadata',
      description: `token_endpoint_auth_method must be one of ${AUTH_METHODS.join(', ')}.`,
    };
  }

  const grantTypes = input.grant_types;
  if (
    grantTypes !== undefined &&
    (!Array.isArray(grantTypes) || !grantTypes.includes('authorization_code'))
  ) {
    return {
      ok: false,
      error: 'invalid_client_metadata',
      description: 'grant_types must include authorization_code.',
    };
  }

  const responseTypes = input.response_types;
  if (
    responseTypes !== undefined &&
    (!Array.isArray(responseTypes) || !responseTypes.includes('code'))
  ) {
    return {
      ok: false,
      error: 'invalid_client_metadata',
      description: 'response_types must include code.',
    };
  }

  const rawName =
    typeof input.client_name === 'string' ? input.client_name.trim() : '';
  const clientUri =
    typeof input.client_uri === 'string' &&
    input.client_uri.length <= MAX_URI_LENGTH &&
    parseUrl(input.client_uri)?.protocol === 'https:'
      ? input.client_uri
      : null;

  return {
    ok: true,
    value: {
      client_name: (rawName || 'Unnamed app').slice(0, MAX_NAME_LENGTH),
      redirect_uris: [...new Set(uris as string[])],
      token_endpoint_auth_method: method as TokenEndpointAuthMethod,
      client_uri: clientUri,
    },
  };
}

export async function createClient(
  db: SupabaseClient,
  registration: ClientRegistration
): Promise<{ client: OAuthClient; clientSecret: string | null } | null> {
  const secret =
    registration.token_endpoint_auth_method === 'none'
      ? null
      : mintSecret(CLIENT_SECRET_PREFIX);

  const { data, error } = await db
    .from('oauth_clients')
    .insert({ ...registration, client_secret_hash: secret?.hash ?? null })
    .select(CLIENT_COLUMNS)
    .single<OAuthClient>();

  if (error || !data) {
    console.error('[oauth] client registration failed:', error);
    return null;
  }
  return { client: data, clientSecret: secret?.secret ?? null };
}

export async function findClient(
  db: SupabaseClient,
  clientId: string | null | undefined
): Promise<OAuthClient | null> {
  if (!clientId || !UUID.test(clientId)) return null;

  const { data, error } = await db
    .from('oauth_clients')
    .select(CLIENT_COLUMNS)
    .eq('id', clientId)
    .maybeSingle<OAuthClient>();

  if (error) {
    console.error('[oauth] client lookup failed:', error);
    return null;
  }
  return data;
}

function formDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface PresentedClientCredentials {
  clientId: string | null;
  clientSecret: string | null;
}

export function readClientCredentials(
  request: Request,
  form: URLSearchParams
): PresentedClientCredentials {
  const header = request.headers.get('authorization');
  const basic = header ? /^Basic\s+(.+)$/i.exec(header.trim()) : null;
  if (basic?.[1]) {
    const decoded = Buffer.from(basic[1], 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator > 0) {
      return {
        clientId: formDecode(decoded.slice(0, separator)),
        clientSecret: formDecode(decoded.slice(separator + 1)),
      };
    }
  }
  return {
    clientId: form.get('client_id'),
    clientSecret: form.get('client_secret'),
  };
}

export function clientSecretMatches(
  client: OAuthClient,
  presented: string | null
): boolean {
  if (client.token_endpoint_auth_method === 'none') return true;
  if (!client.client_secret_hash || !presented) return false;
  return safeEqual(hashSecret(presented), client.client_secret_hash);
}
