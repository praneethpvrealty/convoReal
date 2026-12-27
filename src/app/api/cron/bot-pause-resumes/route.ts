import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { resumeExpiredBotPauses } from '@/lib/whatsapp/inbound/held-replay';

export const maxDuration = 300;

/**
 * Bot pause resumes — an agent's reply pauses the bot on that chat for
 * four hours. When the pause runs out, whatever the customer wrote in
 * the meantime and nobody answered goes through the bot as if it had
 * just arrived. Registered in vercel.json every 5 minutes; a pause is
 * claimed by clearing it, so a rerun never answers twice.
 *
 * Auth: same constant-time shared-secret check as the other crons.
 */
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
    const result = await resumeExpiredBotPauses();
    if (result.resumed > 0) {
      console.log(
        `[bot-pause-resumes] resumed=${result.resumed} replayed=${result.replayed}`
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error('[bot-pause-resumes] sweep failed:', err);
    return NextResponse.json({ error: 'sweep failed' }, { status: 500 });
  }
}
