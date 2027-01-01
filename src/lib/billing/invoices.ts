import type { SupabaseClient } from '@supabase/supabase-js';
import { logText } from '@/lib/whatsapp/inbound/log-text';

/** Issues the invoice of a saved payment, if it is due one. The payment is
 *  already safe, so a failure is only logged: it stays on the list in
 *  Admin → Billing, where it can be issued. */
export async function issueInvoice(
  admin: SupabaseClient,
  payment: { gateway: string; paymentId: string }
): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc('issue_billing_invoice', {
      p_gateway: payment.gateway,
      p_payment_id: payment.paymentId,
    });
    if (error) throw new Error(error.message);
    return data === 'issued';
  } catch (err) {
    console.error(
      '[billing-invoices] no invoice for payment:',
      logText(payment.paymentId),
      err
    );
    return false;
  }
}
