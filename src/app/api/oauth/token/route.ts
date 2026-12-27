import { NextResponse } from 'next/server';

import { authenticateClient } from '@/lib/auth/oauth/client-auth';
import { corsPreflight, oauthError, oauthJson } from '@/lib/auth/oauth/http';
import { clientIp, readForm } from '@/lib/auth/oauth/request';
import {
  exchangeAuthorizationCode,
  refreshTokens,
} from '@/lib/auth/oauth/token-service';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  const limit = await checkRateLimit(
    `oauth:token:${clientIp(request)}`,
    RATE_LIMITS.oauthToken
  );
  if (!limit.success) {
    return oauthError('slow_down', 'Too many token requests.', 429);
  }

  const form = await readForm(request);
  const db = supabaseAdmin();

  const client = await authenticateClient(db, request, form);
  if (client instanceof NextResponse) return client;

  const grantType = form.get('grant_type');
  const result =
    grantType === 'authorization_code'
      ? await exchangeAuthorizationCode(db, client, {
          code: form.get('code'),
          redirectUri: form.get('redirect_uri'),
          codeVerifier: form.get('code_verifier'),
        })
      : grantType === 'refresh_token'
        ? await refreshTokens(db, client, form.get('refresh_token'))
        : {
            ok: false as const,
            error: 'unsupported_grant_type',
            description:
              'grant_type must be authorization_code or refresh_token.',
            status: 400,
          };

  if (!result.ok) {
    return oauthError(result.error, result.description, result.status ?? 400);
  }
  return oauthJson(result.body);
}

export function OPTIONS() {
  return corsPreflight();
}
