import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { hasGeminiKey } from '@/lib/ai/gemini-keys';
import { COPILOT_LIVE_ENABLED } from '@/lib/copilot/config';
import { SPEECH_MAX_CHARS, synthesizeSpeech } from '@/lib/copilot/live/speech';

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!COPILOT_LIVE_ENABLED) {
      return NextResponse.json(
        { error: 'Helper Live is switched off.' },
        { status: 404 }
      );
    }
    const userLimit = await checkRateLimit(
      `copilot-speech:u:${ctx.userId}`,
      RATE_LIMITS.copilotLive
    );
    if (!userLimit.success) return rateLimitResponse(userLimit);
    const accountLimit = await checkRateLimit(
      `copilot-speech:a:${ctx.accountId}`,
      RATE_LIMITS.copilotLiveDaily
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const body = (await request.json().catch(() => null)) as {
      text?: unknown;
    } | null;
    const text =
      typeof body?.text === 'string'
        ? body.text.replace(/\s+/g, ' ').trim().slice(0, SPEECH_MAX_CHARS)
        : '';
    if (!text) {
      return NextResponse.json(
        { error: 'There is nothing to read aloud.' },
        { status: 400 }
      );
    }
    if (!(await hasGeminiKey())) {
      return NextResponse.json(
        { error: 'Reading aloud is not configured on this server.' },
        { status: 503 }
      );
    }
    let wav: Buffer;
    try {
      wav = await synthesizeSpeech(text, ctx.activeUiLanguage, request.signal);
    } catch (error) {
      console.error(
        '[copilot/speak] failed:',
        error instanceof Error ? error.message : error
      );
      return NextResponse.json(
        { error: 'Reading aloud is not available just now.' },
        { status: 503 }
      );
    }
    return new Response(new Uint8Array(wav), {
      headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
