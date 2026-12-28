import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { cancelQueuedSubscriptions } from '@/lib/billing/deleted-workspace-subscriptions';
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
    const result = await cancelQueuedSubscriptions(supabaseAdmin());
    console.log('[subscription-cancellations]', JSON.stringify(result));
    // A stuck one can still charge someone who has no workspace, so every run
    // shows as failed in Vercel's cron history until it is settled.
    return NextResponse.json(
      { data: result },
      { status: result.stuck > 0 ? 500 : 200 }
    );
  } catch (err) {
    const error = err as Error;
    console.error('[subscription-cancellations] failed:', error);
    return NextResponse.json(
      { error: error.message || 'Cancellation retry failed' },
      { status: 500 }
    );
  }
}
