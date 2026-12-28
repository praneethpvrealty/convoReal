import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { checkOverdueRenewals } from '@/lib/billing/failed-renewal';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const maxDuration = 60;

export async function GET(request: Request) {
  const expected =
    process.env.AUTOMATION_CRON_SECRET || process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  }
  const supplied =
    request.headers.get('x-cron-secret') ||
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await checkOverdueRenewals(supabaseAdmin());
    console.log('[failed-renewals]', JSON.stringify(result));
    return NextResponse.json(
      { data: result },
      { status: result.failed > 0 ? 500 : 200 }
    );
  } catch (err) {
    const error = err as Error;
    console.error('[failed-renewals] failed:', error);
    return NextResponse.json(
      { error: error.message || 'Renewal check failed' },
      { status: 500 }
    );
  }
}
