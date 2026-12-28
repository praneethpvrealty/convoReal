import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { readCopilotVoiceRequest } from '@/lib/copilot/voice';
import { logCopilotVoice } from '@/lib/copilot/voice-log';
import { transcribeCopilotVoice } from '@/lib/copilot/voice-transcribe';
import { loadVoiceVocabulary } from '@/lib/copilot/voice-vocabulary';
import { hasGeminiKey } from '@/lib/ai/gemini-keys';

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const userLimit = await checkRateLimit(
      `copilot:voice:u:${ctx.userId}`,
      RATE_LIMITS.copilotVoice
    );
    if (!userLimit.success) return rateLimitResponse(userLimit);
    const accountLimit = await checkRateLimit(
      `copilot:voice:a:${ctx.accountId}`,
      RATE_LIMITS.copilotVoiceDaily
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const [configured, body, vocabulary] = await Promise.all([
      hasGeminiKey(),
      request.json().catch(() => null),
      loadVoiceVocabulary(ctx),
    ]);
    if (!configured) {
      return NextResponse.json(
        { error: 'Voice input is not configured on this server.' },
        { status: 503 }
      );
    }

    const parsed = readCopilotVoiceRequest(body);
    if ('error' in parsed) {
      return NextResponse.json(
        { error: parsed.error },
        { status: parsed.status }
      );
    }

    const voice = await transcribeCopilotVoice(
      parsed.audio,
      parsed.mimeType,
      vocabulary
    );
    if (!voice) {
      return NextResponse.json(
        { error: 'Voice input is not available just now. Please try again.' },
        { status: 503 }
      );
    }
    logCopilotVoice({
      accountId: ctx.accountId,
      userId: ctx.userId,
      platform:
        (body as { platform?: unknown } | null)?.platform === 'mobile'
          ? 'mobile'
          : 'web',
      voice,
    });
    if (!voice.transcript) {
      return NextResponse.json(
        { error: "I couldn't hear a clear instruction. Please try again." },
        { status: 422 }
      );
    }
    return NextResponse.json({ data: voice });
  } catch (error) {
    return toErrorResponse(error);
  }
}
