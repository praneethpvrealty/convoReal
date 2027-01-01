import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { readInvoiceSeller } from '@/lib/billing/invoice-seller';
import type { PaymentWithoutInvoice } from '@/lib/invoices/billing-invoice';
import { issueInvoice } from '@/lib/billing/invoices';
import { supabaseAdmin } from '@/lib/supabase/admin';

const SELLER =
  'legal_name, address_lines, gstin, sac, number_prefix, issuing' as const;

const failed = (what: string, error: unknown) => {
  console.error(`[admin/billing-invoices] ${what}:`, error);
  return NextResponse.json(
    { error: 'Something went wrong. Please try again.' },
    { status: 500 }
  );
};

// GET /api/admin/billing-invoices
// Who issues our invoices, and the payments with GST that have none yet.
export async function GET() {
  try {
    await requirePlatformAdmin();
    const admin = supabaseAdmin();
    const [seller, waiting] = await Promise.all([
      admin.from('billing_invoice_seller').select(SELLER).maybeSingle(),
      admin.rpc('billing_payments_without_invoice'),
    ]);
    const error = seller.error ?? waiting.error;
    if (error) return failed('not read', error);
    return NextResponse.json({
      data: { seller: seller.data, waiting: waiting.data ?? [] },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// PUT /api/admin/billing-invoices
// Saves who issues them. Invoices already issued keep what they say.
export async function PUT(request: Request) {
  try {
    await requirePlatformAdmin();
    const read = readInvoiceSeller(await request.json().catch(() => null));
    if ('error' in read) {
      return NextResponse.json({ error: read.error }, { status: 400 });
    }
    const { data, error } = await supabaseAdmin()
      .from('billing_invoice_seller')
      .upsert({ id: true, ...read.seller }, { onConflict: 'id' })
      .select(SELLER)
      .single();
    if (error) return failed('seller not saved', error);
    return NextResponse.json({ data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// POST /api/admin/billing-invoices
// Issues every waiting invoice that can be issued, oldest payment first.
export async function POST() {
  try {
    await requirePlatformAdmin();
    const admin = supabaseAdmin();
    const { data, error } = await admin.rpc('billing_payments_without_invoice');
    if (error) return failed('not read', error);
    const ready = ((data ?? []) as PaymentWithoutInvoice[]).filter(
      (payment) => !payment.hold
    );
    let issued = 0;
    for (const payment of ready) {
      const done = await issueInvoice(admin, {
        gateway: payment.gateway,
        paymentId: payment.payment_id,
      });
      if (done) issued += 1;
    }
    return NextResponse.json({
      data: { issued, failed: ready.length - issued },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
