import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { runStorageDeletionJobs } from '@/lib/storage/stored-file-deletion';

export const maxDuration = 300;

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
    const result = await runStorageDeletionJobs();
    console.log('[storage-deletions]', JSON.stringify(result));
    return NextResponse.json({ data: result });
  } catch (err) {
    const error = err as Error;
    console.error('[storage-deletions] failed:', error);
    return NextResponse.json(
      { error: error.message || 'Storage deletion failed' },
      { status: 500 }
    );
  }
}
