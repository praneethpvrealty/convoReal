import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  authorizeRedirect,
  issueAuthorizationCode,
  pickAuthorizeParams,
  validateAuthorizeRequest,
} from '@/lib/auth/oauth/authorize';
import { requestOrigin } from '@/lib/auth/oauth/metadata';
import { accountHasApiAccess } from '@/lib/billing/gates';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const origin = requestOrigin(request);

    if (request.headers.get('origin') !== origin) {
      return NextResponse.json(
        { error: 'This request must come from the ConvoReal consent screen.' },
        { status: 403 }
      );
    }

    const limit = await checkRateLimit(
      `oauth:authorize:${ctx.userId}`,
      RATE_LIMITS.oauthToken
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== 'object' || body === null) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }
    const input = body as Record<string, unknown>;

    const db = supabaseAdmin();
    const validation = await validateAuthorizeRequest(
      db,
      pickAuthorizeParams(input),
      origin
    );
    if (validation.kind === 'invalid') {
      return NextResponse.json({ error: validation.message }, { status: 400 });
    }
    if (validation.kind === 'redirect') {
      return NextResponse.json({ data: { redirect_to: validation.location } });
    }

    const { request: authorize } = validation;
    if (input.decision !== 'allow') {
      return NextResponse.json({
        data: {
          redirect_to: authorizeRedirect(
            authorize.redirectUri,
            origin,
            authorize.state,
            {
              error: 'access_denied',
              error_description: 'The request was declined.',
            }
          ),
        },
      });
    }

    if (!(await accountHasApiAccess(db, ctx.accountId))) {
      return NextResponse.json(
        {
          error:
            'Connecting an app is included on the Agency plan. This workspace is on a plan that does not include it.',
          code: 'plan_upgrade_required',
          upgradeRequired: 'agency',
        },
        { status: 402 }
      );
    }

    const scopes = authorize.scopes.filter(
      (scope) =>
        scope === 'read' || (input.allow_write !== false && !ctx.isReadOnly)
    );
    const code = await issueAuthorizationCode(db, authorize, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      scopes,
    });
    if (!code) {
      return NextResponse.json(
        { error: 'Could not complete the connection. Try again.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      data: {
        redirect_to: authorizeRedirect(
          authorize.redirectUri,
          origin,
          authorize.state,
          { code }
        ),
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
