import { NextResponse } from 'next/server';

import {
  requireRole,
  toErrorResponse,
  UserFacingError,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { setRequirementSenderBlocked } from '@/lib/requirements/account-share';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const limit = await checkRateLimit(
      `agent:blockSender:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const [{ id }, body] = await Promise.all([
      params,
      request.json().catch(() => null),
    ]);
    if (typeof body?.blocked !== 'boolean') {
      throw new UserFacingError("'blocked' must be true or false");
    }
    await setRequirementSenderBlocked(ctx, id, body.blocked);
    return NextResponse.json({ data: { blocked: body.blocked } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
