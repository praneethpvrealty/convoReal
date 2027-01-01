import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { renderBillingInvoicePdf } from '@/lib/billing/invoice-pdf';
import type { BillingInvoice } from '@/lib/invoices/billing-invoice';
import { supabaseAdmin } from '@/lib/supabase/admin';

// GET /api/billing/gst-invoices/[id]/pdf
// Drawn from the saved invoice, which never changes.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('owner');
    const { id } = await params;
    const { data, error } = await supabaseAdmin()
      .from('billing_invoices')
      .select('*')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (error) {
      console.error('[billing/gst-invoices] not read:', error);
      return NextResponse.json(
        { error: 'Could not open the invoice. Please try again.' },
        { status: 500 }
      );
    }
    if (!data) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
    }
    const invoice = data as BillingInvoice;
    const pdf = renderBillingInvoicePdf(invoice);
    const disposition =
      new URL(request.url).searchParams.get('download') === '1'
        ? 'attachment'
        : 'inline';
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdf.length),
        'Content-Disposition': `${disposition}; filename="Invoice-${invoice.invoice_number.replaceAll('/', '-')}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
