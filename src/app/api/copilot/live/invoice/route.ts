import { NextResponse } from 'next/server';

import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { COPILOT_LIVE_ENABLED } from '@/lib/copilot/config';
import { LIVE_INVOICE_WHO, readLiveInvoice } from '@/lib/copilot/live/invoice';
import { createLiveInvoice } from '@/lib/copilot/live/invoice-draft';
import { parseEventSource } from '@/lib/deals/events';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function POST(request: Request) {
  try {
    const ctx = await requireWriteRole('agent');
    if (!COPILOT_LIVE_ENABLED) {
      return NextResponse.json(
        { error: 'Helper Live is switched off.' },
        { status: 404 }
      );
    }
    const limit = await checkRateLimit(
      `invoiceCreate:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      invoice?: unknown;
      source?: unknown;
    } | null;
    const asked = readLiveInvoice(body?.invoice);
    if (!asked) {
      return NextResponse.json({ error: LIVE_INVOICE_WHO }, { status: 400 });
    }

    const created = await createLiveInvoice(
      ctx,
      asked,
      parseEventSource(body?.source),
      request
    );
    if ('error' in created) {
      return NextResponse.json(
        { error: created.error },
        { status: created.status }
      );
    }
    return NextResponse.json(
      { data: created },
      { status: created.existing ? 200 : 201 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
