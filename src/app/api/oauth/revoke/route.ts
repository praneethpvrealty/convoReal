import { NextResponse } from 'next/server';

import { authenticateClient } from '@/lib/auth/oauth/client-auth';
import { corsPreflight, oauthError, oauthJson } from '@/lib/auth/oauth/http';
import { clientIp, readForm } from '@/lib/auth/oauth/request';
import { revokeToken } from '@/lib/auth/oauth/token-service';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  const limit = await checkRateLimit(
    `oauth:revoke:${clientIp(request)}`,
    RATE_LIMITS.oauthToken
  );
  if (!limit.success) {
    return oauthError('slow_down', 'Too many requests.', 429);
  }

  const form = await readForm(request);
  const db = supabaseAdmin();

  const client = await authenticateClient(db, request, form);
  if (client instanceof NextResponse) return client;

  await revokeToken(db, client, form.get('token'));
  return oauthJson({});
}

export function OPTIONS() {
  return corsPreflight();
}
