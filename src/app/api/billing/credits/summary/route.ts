import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { loadAllPages } from '@/lib/calendar/calendar-data';
import { summarizeCreditUsage } from '@/lib/format/credit-usage';

function rangeStart(range: string): Date {
  const now = new Date();
  if (range === '30d')
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (range === '3m')
    return new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
  // default: 'month' — start of current calendar month
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

// GET /api/billing/credits/summary — spend aggregated per AI feature.
// Query params: range (month|30d|3m, default month)
export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const range = searchParams.get('range') ?? 'month';
    const since = rangeStart(range).toISOString();

    const rows = await loadAllPages(async (from, to) => {
      const { data, error } = await ctx.supabase
        .from('credit_transactions')
        .select('ai_feature, amount')
        .eq('account_id', ctx.accountId)
        .eq('type', 'ai_burn')
        .gte('created_at', since)
        .order('created_at')
        .order('id')
        .range(from, to);
      if (error) throw error;
      return data ?? [];
    }).catch((error: unknown) => {
      console.error('[GET /api/billing/credits/summary] query error:', error);
      return null;
    });

    if (!rows) {
      return NextResponse.json(
        { error: 'Failed to load spend summary' },
        { status: 500 }
      );
    }

    return NextResponse.json({ range, ...summarizeCreditUsage(rows) });
  } catch (err) {
    return toErrorResponse(err);
  }
}
