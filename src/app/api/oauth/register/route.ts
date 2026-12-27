import { createClient, parseRegistration } from '@/lib/auth/oauth/clients';
import { corsPreflight, oauthError, oauthJson } from '@/lib/auth/oauth/http';
import { clientIp } from '@/lib/auth/oauth/request';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  const limit = await checkRateLimit(
    `oauth:register:${clientIp(request)}`,
    RATE_LIMITS.oauthRegister
  );
  if (!limit.success) {
    return oauthError(
      'temporarily_unavailable',
      'Too many registrations. Try again later.',
      429
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return oauthError('invalid_client_metadata', 'The body must be JSON.');
  }

  const parsed = parseRegistration(body);
  if (!parsed.ok) return oauthError(parsed.error, parsed.description);

  const created = await createClient(supabaseAdmin(), parsed.value);
  if (!created) {
    return oauthError('server_error', 'The app could not be registered.', 500);
  }

  const { client, clientSecret } = created;
  return oauthJson(
    {
      client_id: client.id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(clientSecret
        ? { client_secret: clientSecret, client_secret_expires_at: 0 }
        : {}),
      client_name: client.client_name,
      redirect_uris: client.redirect_uris,
      token_endpoint_auth_method: client.token_endpoint_auth_method,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      ...(client.client_uri ? { client_uri: client.client_uri } : {}),
    },
    201
  );
}

export function OPTIONS() {
  return corsPreflight();
}
