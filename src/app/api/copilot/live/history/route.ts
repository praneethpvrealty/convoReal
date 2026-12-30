import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  clearLiveResults,
  listLiveResults,
} from '@/lib/copilot/live/saved-results';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// GET    /api/copilot/live/history  The caller's own last Helper Live results.
// DELETE /api/copilot/live/history  Clears them.

async function caller() {
  const ctx = await getCurrentAccount();
  const limit = await checkRateLimit(
    `copilot-live-history:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  return { ctx, limit };
}

export async function GET() {
  try {
    const { ctx, limit } = await caller();
    if (!limit.success) return rateLimitResponse(limit);
    return NextResponse.json({ data: await listLiveResults(ctx) });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const { ctx, limit } = await caller();
    if (!limit.success) return rateLimitResponse(limit);
    await clearLiveResults(ctx);
    return NextResponse.json({ data: { cleared: true } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
