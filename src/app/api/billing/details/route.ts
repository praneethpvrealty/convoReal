import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { readBillingDetails } from '@/lib/invoices/billing-details';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

const COLUMNS = 'billing_name, address_lines, country, state_code, gstin';

// GET /api/billing/details
// Who the workspace is billed as, or null until its owner says.
export async function GET() {
  try {
    const ctx = await requireRole('owner');
    const { data, error } = await supabaseAdmin()
      .from('billing_details')
      .select(COLUMNS)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (error) {
      console.error('[billing/details] not read:', error);
      return NextResponse.json(
        { error: 'Could not load your billing details. Please try again.' },
        { status: 500 }
      );
    }
    return NextResponse.json({ data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// PUT /api/billing/details
// Replaces them as a whole.
export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('owner');

    const limit = await checkRateLimit(
      `billingDetails:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const read = readBillingDetails(await request.json().catch(() => null));
    if ('error' in read) {
      return NextResponse.json({ error: read.error }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin()
      .from('billing_details')
      .upsert(
        { account_id: ctx.accountId, ...read.details },
        { onConflict: 'account_id' }
      )
      .select(COLUMNS)
      .single();
    if (error) {
      console.error('[billing/details] not saved:', error);
      return NextResponse.json(
        { error: 'Could not save your billing details. Please try again.' },
        { status: 500 }
      );
    }
    return NextResponse.json({ data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
