import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { parseAudience } from '@/lib/broadcasts/audience';
import { checkBroadcastAudience } from '@/lib/broadcasts/audience-check';
import { BROADCAST_MESSAGE_MAX } from '@/lib/broadcasts/carrier-template';

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');

    const body = await request.json().catch(() => null);
    const parsed = parseAudience(body?.audience);
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const warnings = await checkBroadcastAudience(
      { supabase: ctx.supabase, accountId: ctx.accountId },
      parsed.audience,
      {
        optedInOnly: body?.optedInOnly === true,
        message:
          typeof body?.message === 'string'
            ? body.message.slice(0, BROADCAST_MESSAGE_MAX)
            : '',
      }
    );

    return NextResponse.json({ data: warnings });
  } catch (err) {
    return toErrorResponse(err);
  }
}
