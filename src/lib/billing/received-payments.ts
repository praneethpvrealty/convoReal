import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentGateway } from '@/lib/credits/types';
import { notifyPlatformAdmins } from '@/lib/notifications/platform-admins';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import { issueInvoice } from './invoices';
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

export const GATEWAY_NAME: Record<PaymentGateway, string> = {
  razorpay: 'Razorpay',
  stripe: 'Stripe',
};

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

/** Several events can report one payment. The first says whose it is, and a
 *  later one only fills gaps. One that contradicts it changes nothing, and since
 *  sending it again would not help, the platform admins are told instead and
 *  this answers false: the saved record is not this payment's as reported.
 *  Throws when the payment could not be saved, which is worth trying again. */
export async function savePayment(
  admin: SupabaseClient,
  { accountId, kind }: PaymentOwner,
  payment: PaymentFacts
): Promise<boolean> {
  const { data, error } = await admin.rpc('save_billing_payment', {
    p_account_id: accountId,
    p_kind: kind,
    p_gateway: payment.gateway,
    p_payment_id: payment.paymentId,
    p_order_id: payment.orderId,
    p_subscription_id: payment.subscriptionId,
    p_invoice_id: payment.invoiceId,
    p_amount: payment.amount,
    p_currency: payment.currency,
    p_paid_at: payment.paidAt,
  });
  if (error) throw new Error(`[billing-payments] ${error.message}`);

  const conflicts = (data ?? []) as string[];
  if (!conflicts.length) {
    await issueInvoice(admin, payment);
    return true;
  }
  const gateway = GATEWAY_NAME[payment.gateway];
  const different = conflicts.join(', ');
  console.error(
    `[billing-payments] ${gateway} payment ${logText(payment.paymentId)} was reported again, for account ${accountId}, with a different ${different}; the first record was kept`
  );
  const openOrder =
    kind === 'credit_topup' && payment.gateway === 'razorpay'
      ? ` Order ${payment.orderId} stays open: once the record is corrected, run the manual credit grant for it. It never adds credits twice.`
      : '';
  await notifyPlatformAdmins({
    type: 'payment_record',
    title: `A ${gateway} payment was reported with different details`,
    body: `Payment ${payment.paymentId} is already saved with a different ${different}. The first record was kept. Check the payment in the ${gateway} dashboard.${openOrder}`,
    link: '/admin',
    channels: { inApp: true, whatsapp: false, push: true },
  });
  return false;
}

/** A top-up order counts as paid only once its own payment is saved as reported.
 *  Otherwise it stays open and can be confirmed again: this throws when trying
 *  again may work, and answers false when the saved record has to be corrected
 *  first. */
export async function settleTopupOrder(
  admin: SupabaseClient,
  order: { accountId: string; orderId: string },
  payment: PaymentFacts | null
): Promise<boolean> {
  const { orderId } = order;
  if (!payment || (payment.orderId ?? orderId) !== orderId) {
    throw new Error('[billing-payments] not a payment of this order');
  }
  const saved = await savePayment(
    admin,
    { accountId: order.accountId, kind: 'credit_topup' },
    { ...payment, orderId }
  );
  if (!saved) return false;
  const { data, error } = await admin
    .from('razorpay_orders')
    .update({ status: 'paid', payment_id: payment.paymentId })
    .eq('order_id', orderId)
    .eq('account_id', order.accountId)
    .select('id');
  if (error || !data?.length) {
    throw new Error(
      `[billing-payments] order not marked paid: ${error?.message ?? 'not found'}`
    );
  }
  return true;
}
