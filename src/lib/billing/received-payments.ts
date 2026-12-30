import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentGateway } from '@/lib/credits/types';
import type { RefundKind } from './types';

export interface PaymentFacts {
  gateway: PaymentGateway;
  paymentId: string;
  orderId: string | null;
  subscriptionId: string | null;
  invoiceId: string | null;
  /** In the currency's smallest unit. */
  amount: number | null;
  currency: string | null;
  paidAt: string | null;
}

export interface PaymentOwner {
  accountId: string;
  kind: Exclude<RefundKind, 'unmatched'>;
}

interface RazorpayPaymentEntity {
  id?: unknown;
  order_id?: unknown;
  invoice_id?: unknown;
  amount?: unknown;
  currency?: unknown;
  created_at?: unknown;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null;

const positiveInteger = (value: unknown): number | null =>
  Number.isInteger(value) && (value as number) > 0 ? (value as number) : null;

/** Both gateways report times in seconds. */
export function isoFromSeconds(seconds: unknown): string | null {
  const value = Number(seconds);
  return value > 0 ? new Date(value * 1000).toISOString() : null;
}

/** Only what Razorpay reported: a fact it left out stays empty and is never
 *  worked out from our prices. Null when it names no payment. */
export function toRazorpayPayment(
  payment: RazorpayPaymentEntity | undefined,
  subscriptionId: string | null = null
): PaymentFacts | null {
  const paymentId = text(payment?.id);
  if (!payment || !paymentId) return null;
  return {
    gateway: 'razorpay',
    paymentId,
    orderId: text(payment.order_id),
    subscriptionId,
    invoiceId: text(payment.invoice_id),
    amount: positiveInteger(payment.amount),
    currency: text(payment.currency)?.toUpperCase() ?? null,
    paidAt: isoFromSeconds(payment.created_at),
  };
}

/** One row per payment. Several events can report one payment and not all of
 *  them carry every fact, so a later one fills gaps and never clears a fact
 *  already saved. */
export async function savePayment(
  admin: SupabaseClient,
  { accountId, kind }: PaymentOwner,
  payment: PaymentFacts
): Promise<void> {
  const facts = {
    order_id: payment.orderId,
    subscription_id: payment.subscriptionId,
    invoice_id: payment.invoiceId,
    amount: payment.amount,
    currency: payment.currency,
    paid_at: payment.paidAt,
  };
  const { error } = await admin.from('billing_payments').upsert(
    {
      account_id: accountId,
      kind,
      gateway: payment.gateway,
      payment_id: payment.paymentId,
      ...Object.fromEntries(
        Object.entries(facts).filter(([, value]) => value !== null)
      ),
    },
    { onConflict: 'gateway,payment_id' }
  );
  if (error) throw new Error(`[billing-payments] ${error.message}`);
}
