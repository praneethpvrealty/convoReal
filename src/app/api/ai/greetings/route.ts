import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { checkPlanLimit, gateResponse } from '@/lib/billing/gates';
import { burnCredits } from '@/lib/credits/burn';
import { newBurnKey, refundBurn } from '@/lib/credits/refund-burn';
import { AI_FEATURE_COSTS } from '@/lib/credits/types';
import { generateText } from '@/lib/ai/gemini';
import {
  hasImageProvider,
  IMAGE_PROVIDER_UNAVAILABLE,
} from '@/lib/ai/image-gen';

// POST /api/ai/greetings
// Generates a personalized text greeting and a festive graphic card image
export async function POST(request: Request) {
  let ctx;
  const cost = AI_FEATURE_COSTS.greetings_generate;

  try {
    ctx = await requireRole('agent');

    const limit = await checkRateLimit(
      `agent:greetings:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    // Plan gate: AI features require solo_pro or higher
    const gate = await checkPlanLimit(ctx, 'ai');
    if (!gate.allowed) return gateResponse(gate);

    const body = await request.json().catch(() => null);
    if (!body || !body.occasion || !body.contactName) {
      return NextResponse.json(
        { error: 'occasion and contactName are required' },
        { status: 400 }
      );
    }

    const { occasion, contactName, generateImage = false } = body;

    if (generateImage && !(await hasImageProvider('huggingface'))) {
      console.error('[AI Greetings] No image provider configured.');
      return NextResponse.json(
        { error: IMAGE_PROVIDER_UNAVAILABLE },
        { status: 400 }
      );
    }

    // Burn credits
    const burnKey = newBurnKey('greetings_generate');
    const burn = await burnCredits(ctx.accountId, 'greetings_generate', cost, {
      retryKey: burnKey,
    });
    if (!burn.success) {
      return NextResponse.json(
        {
          error: 'Insufficient credits for AI greetings generation.',
          creditsNeeded: cost,
          upgradeRequired: true,
        },
        { status: 402 }
      );
    }

    let textResult = '';
    let imageResult = '';

    try {
      // 1. Generate text greeting via Gemini
      const systemInstruction =
        'You are an elite, personal real estate relationship manager. Write a warm, customized personal greeting message for WhatsApp.';
      const prompt = `Write a short, engaging, and personal greeting for my client named "${contactName}" for the occasion: "${occasion}". Make it professional yet warm, and keep it under 3-4 sentences so it fits perfectly in a WhatsApp message. Do not include placeholders like [Your Name], just write the greeting itself.`;

      textResult = await generateText(prompt, systemInstruction, {
        tier: 'lite',
        feature: 'greetings_generate',
      });

      // 2. Generate graphic card image if requested. Uses the shared
      // generator (Hugging Face free path, Imagen fallback). Image
      // failure never fails the request — the text greeting still ships.
      if (generateImage) {
        try {
          const { designGreetingCard } = await import('@/lib/greetings/card');
          const card = await designGreetingCard({
            db: ctx.supabase,
            accountId: ctx.accountId,
            agencyName: ctx.account.name,
            occasionLabel: String(occasion),
          });
          imageResult = `data:${card.mimeType};base64,${card.buffer.toString('base64')}`;
        } catch (imgErr) {
          console.error(
            '[Greetings AI] Image generation failed, returning text only:',
            (imgErr as Error).message
          );
        }
      }

      return NextResponse.json({
        text: textResult.trim(),
        imageUrl: imageResult || undefined,
      });
    } catch (generationErr) {
      // Refund credits on failure
      await refundBurn(ctx.accountId, 'greetings_generate', burnKey);
      throw generationErr;
    }
  } catch (err) {
    console.error('[POST /api/ai/greetings] error:', err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to generate greeting',
      },
      { status: 500 }
    );
  }
}
