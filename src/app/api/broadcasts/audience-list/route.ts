import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { listAudienceOnServer } from '@/lib/broadcasts/sender';
import { parseAudience } from '@/lib/broadcasts/audience';
import { MAX_SEND_LIST } from '@/lib/broadcasts/send-list';

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');

    const body = await request.json().catch(() => null);
    const parsed = parseAudience(body?.audience);
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    if (parsed.audience.type === 'csv') {
      return NextResponse.json(
        { error: 'Edit a pasted list in the numbers box.' },
        { status: 400 }
      );
    }

    const list = await listAudienceOnServer(
      ctx.supabase,
      ctx.accountId,
      parsed.audience,
      {
        optedInOnly: body?.optedInOnly === true,
        skipLimited: body?.skipLimited === true,
      }
    );
    if (!list) {
      return NextResponse.json(
        {
          error: `This audience has more than ${MAX_SEND_LIST.toLocaleString('en-IN')} people, too many to edit one by one. Narrow it by tag first.`,
          code: 'SEND_LIST_TOO_LONG',
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ data: list });
  } catch (err) {
    return toErrorResponse(err);
  }
}
