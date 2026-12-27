import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  clientSecretMatches,
  findClient,
  readClientCredentials,
  type OAuthClient,
} from '@/lib/auth/oauth/clients';
import { oauthError } from '@/lib/auth/oauth/http';

export async function authenticateClient(
  db: SupabaseClient,
  request: Request,
  form: URLSearchParams
): Promise<OAuthClient | NextResponse> {
  const presented = readClientCredentials(request, form);
  const client = await findClient(db, presented.clientId);

  if (!client || !clientSecretMatches(client, presented.clientSecret)) {
    return oauthError('invalid_client', 'Unknown client or bad secret.', 401, {
      'WWW-Authenticate': 'Basic realm="oauth"',
    });
  }
  return client;
}
