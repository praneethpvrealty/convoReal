import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { confirmPaidCheckout } from '@/lib/billing/paid-subscription';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST() {
  try {
    const ctx = await requireRole('owner');

    const limit = await checkRateLimit(
      `owner:confirmSubscription:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const plan = await confirmPaidCheckout(supabaseAdmin(), ctx.accountId);
    return NextResponse.json({ activated: plan !== null, plan });
  } catch (err) {
    return toErrorResponse(err);
  }
}
