import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  insertInvoiceDraft,
  loadInvoiceDeal,
  prepareInvoice,
} from '@/lib/invoices/create-draft';
import type { InvoiceSide } from '@/lib/invoices/types';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

const SIDES: InvoiceSide[] = ['buyer', 'seller', 'both'];

// GET /api/deals/[id]/brokerage-invoices — every invoice raised from
// this deal.
//
// Note the path. `/api/deals/[id]/invoices` is a different feature that
// landed separately: it stores invoice FILES an agent uploads against a
// deal. These are invoices the Engine GENERATES from the deal, which is
// why they are records with a number and a status rather than objects in
// a bucket. The two are worth consolidating — see the note on the PR —
// but neither should silently take the other's endpoint.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id: dealId } = await params;

    const { data, error } = await ctx.supabase
      .from('invoices')
      .select('*')
      .eq('deal_id', dealId)
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ data: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// POST /api/deals/[id]/brokerage-invoices — raise a draft, prefilled from the deal.
//
// The whole point of the feature: the response should be something the
// agent can issue without typing, so everything the Engine already knows
// is assembled here rather than asked for.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: dealId } = await params;

    const limit = await checkRateLimit(
      `invoiceCreate:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => ({}))) ?? {};

    const deal = await loadInvoiceDeal(ctx, dealId);
    if ('error' in deal) {
      return NextResponse.json({ error: deal.error }, { status: deal.status });
    }

    const prepared = await prepareInvoice(ctx, deal, {
      side: SIDES.includes(body.side) ? body.side : undefined,
      sharePercent:
        body.share_percent !== undefined &&
        Number.isFinite(Number(body.share_percent))
          ? Math.min(Math.max(Number(body.share_percent), 0.01), 100)
          : undefined,
      invoiceDate:
        typeof body.invoice_date === 'string' ? body.invoice_date : undefined,
    });
    const created = await insertInvoiceDraft(
      ctx,
      { ...deal, id: dealId },
      prepared,
      request
    );
    if ('error' in created) {
      return NextResponse.json(
        { error: created.error },
        { status: created.status }
      );
    }

    return NextResponse.json({ data: created.invoice }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
