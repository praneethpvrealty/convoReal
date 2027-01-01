import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';

// GET /api/billing/gst-invoices
// The GST invoices we issued this workspace, newest first.
export async function GET() {
  try {
    const ctx = await requireRole('owner');
    const { data, error } = await supabaseAdmin()
      .from('billing_invoices')
      .select(
        'id, invoice_number, invoice_date, description, total, currency, created_at'
      )
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      console.error('[billing/gst-invoices] not read:', error);
      return NextResponse.json(
        { error: 'Could not load your invoices. Please try again.' },
        { status: 500 }
      );
    }
    return NextResponse.json({ data: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}
