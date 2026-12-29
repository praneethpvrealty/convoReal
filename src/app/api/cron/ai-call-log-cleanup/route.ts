import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { deleteOldAiCallLogs } from '@/lib/ai/call-log-retention';
import { deleteOldLiveResults } from '@/lib/copilot/live/saved-results';
import { supabaseAdmin } from '@/lib/supabase/admin';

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
    const db = supabaseAdmin();
    const [deleted, liveResults] = await Promise.all([
      deleteOldAiCallLogs(db),
      deleteOldLiveResults(db),
    ]);
    const data = { deleted, liveResults };
    console.log('[ai-call-log-cleanup]', JSON.stringify(data));
    return NextResponse.json({ data });
  } catch (err) {
    const error = err as Error;
    console.error('[ai-call-log-cleanup] failed:', error);
    return NextResponse.json(
      { error: error.message || 'AI log cleanup failed' },
      { status: 500 }
    );
  }
}
