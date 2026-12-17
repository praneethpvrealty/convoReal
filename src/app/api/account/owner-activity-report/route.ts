import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const { data, error } = await ctx.supabase
      .from('accounts')
      .select('owner_activity_report')
      .eq('id', ctx.accountId)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json({
      enabled: data?.owner_activity_report !== false,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireRole('admin');

    const limit = await checkRateLimit(
      `owner-activity-report:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await req.json().catch(() => ({}))) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      return NextResponse.json(
        { error: "'enabled' must be a boolean" },
        { status: 400 }
      );
    }

    const { error } = await supabaseAdmin()
      .from('accounts')
      .update({ owner_activity_report: body.enabled })
      .eq('id', ctx.accountId);
    if (error) throw error;

    return NextResponse.json({ enabled: body.enabled });
  } catch (err) {
    return toErrorResponse(err);
  }
}
