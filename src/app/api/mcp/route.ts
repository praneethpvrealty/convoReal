import { NextResponse, type NextRequest } from 'next/server';

import { handleMcpRequest } from '../../../../mcp/src/http.ts';
import {
  AccountArchivedError,
  ForbiddenError,
  UnauthorizedError,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  extractApiKey,
  hashApiKey,
  resolveCredential,
} from '@/lib/auth/api-keys';
import { OAUTH_CORS_HEADERS, corsPreflight } from '@/lib/auth/oauth/http';
import { bearerChallenge, requestOrigin } from '@/lib/auth/oauth/metadata';
import { dispatchV1 } from '@/lib/mcp/v1-dispatch';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const maxDuration = 60;

function unauthorized(origin: string, description: string, error?: string) {
  return NextResponse.json(
    { error: description },
    {
      status: 401,
      headers: {
        ...OAUTH_CORS_HEADERS,
        'WWW-Authenticate': bearerChallenge(origin, error),
      },
    }
  );
}

export async function POST(request: NextRequest) {
  const origin = requestOrigin(request);

  const credential = extractApiKey(request);
  if (!credential) {
    return unauthorized(origin, 'Sign in to ConvoReal to use this connector.');
  }

  const limit = await checkRateLimit(
    `mcp:${hashApiKey(credential)}`,
    RATE_LIMITS.apiKeyV1
  );
  if (!limit.success) return rateLimitResponse(limit);

  try {
    await resolveCredential(credential);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return unauthorized(origin, err.message, 'invalid_token');
    }
    if (err instanceof ForbiddenError || err instanceof AccountArchivedError) {
      return toErrorResponse(err);
    }
    throw err;
  }

  const response = await handleMcpRequest(request, {
    baseUrl: origin,
    apiKey: credential,
    fetch: dispatchV1,
  });
  for (const [name, value] of Object.entries(OAUTH_CORS_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

function methodNotAllowed() {
  return NextResponse.json(
    { error: 'This endpoint accepts POST only.' },
    { status: 405, headers: { ...OAUTH_CORS_HEADERS, Allow: 'POST' } }
  );
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

export function OPTIONS() {
  return corsPreflight();
}
