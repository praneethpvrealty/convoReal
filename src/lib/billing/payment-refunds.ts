import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyPlatformAdmins } from '@/lib/notifications/platform-admins';
import { refundAmount } from './analytics';
import type { RefundKind, RefundStatus } from './types';

export interface RazorpayRefund {
  id: string;
  paymentId: string;
  orderId: string | null;
  status: RefundStatus;
  statusAt: string;
  /** In the currency's smallest unit. */
  amount: number;
  paymentAmount: number | null;
  currency: string;
  refundedAt: string;
}

interface RefundedPayment {
  accountId: string | null;
  kind: RefundKind;
}

const EVENT_STATUS: Record<string, RefundStatus> = {
  'refund.processed': 'processed',
  'refund.failed': 'failed',
};

function toIso(seconds: unknown): string | null {
  const value = Number(seconds);
  return value > 0 ? new Date(value * 1000).toISOString() : null;
}

/** Null when the event does not say which refund or payment it is about. */
export function toRazorpayRefund(
  eventType: string,
  eventCreatedAt: unknown,
  refund: Record<string, unknown> | undefined,
  payment: Record<string, unknown> | undefined
): RazorpayRefund | null {
  const id = String(refund?.id ?? '');
  const paymentId = String(refund?.payment_id ?? payment?.id ?? '');
  const amount = Number(refund?.amount);
  if (!id || !paymentId || !(amount > 0)) return null;

  const reported = String(refund?.status ?? '');
  const statusAt = toIso(eventCreatedAt) ?? new Date().toISOString();
  return {
    id,
    paymentId,
    orderId: payment?.order_id ? String(payment.order_id) : null,
    status:
      EVENT_STATUS[eventType] ??
      (reported === 'processed' || reported === 'failed'
        ? reported
        : 'pending'),
    statusAt,
    amount,
    paymentAmount: payment?.amount ? Number(payment.amount) : null,
    currency: String(refund?.currency ?? 'INR'),
    refundedAt: toIso(refund?.created_at) ?? statusAt,
  };
}

async function findRefundedPayment(
  admin: SupabaseClient,
  { paymentId, orderId }: RazorpayRefund
): Promise<RefundedPayment> {
  const lookups: [RefundKind, table: string, column: string, id: string][] = [
    ['subscription', 'subscription_events', 'razorpay_event_id', paymentId],
  ];
  if (orderId) {
    lookups.push(
      ['credit_topup', 'credit_transactions', 'gateway_order_id', orderId],
      [
        'marketplace',
        'account_marketplace_items',
        'razorpay_order_id',
        orderId,
      ],
      ['credit_topup', 'razorpay_orders', 'order_id', orderId]
    );
  }
  for (const [kind, table, column, id] of lookups) {
    const { data, error } = await admin
      .from(table)
      .select('account_id')
      .eq(column, id)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`[payment-refunds] ${table}: ${error.message}`);
    if (data) return { accountId: data.account_id as string, kind };
  }
  return { accountId: null, kind: 'unmatched' };
}

const NEXT_STEP: Record<RefundKind, string> = {
  subscription:
    'The refund does not end their plan. If they are leaving, cancel the subscription in Razorpay, then set the workspace to Starter in Admin → Organizations. Credits they have not used can be taken back in Admin → Billing.',
  credit_topup:
    'Credits from this top-up that they have not used can be taken back in Admin → Billing.',
  marketplace: 'The add-on they bought stays in their workspace.',
  unmatched:
    'The payment is not recorded for any workspace here. The workspace may have been deleted.',
};

async function alertAdmins(
  admin: SupabaseClient,
  refund: RazorpayRefund,
  payment: RefundedPayment
): Promise<void> {
  const { data } = payment.accountId
    ? await admin
        .from('accounts')
        .select('name')
        .eq('id', payment.accountId)
        .maybeSingle()
    : { data: null };
  const amount = refundAmount(refund.amount, refund.currency);
  const to = payment.accountId ? ` to ${data?.name || 'a workspace'}` : '';
  const failed = refund.status === 'failed';
  await notifyPlatformAdmins({
    type: 'payment_refund',
    ...(failed
      ? {
          title: `A refund of ${amount}${to} failed`,
          body: `The customer has not been paid back. Look up ${refund.id} in the Razorpay dashboard and ask Razorpay support before you try again.`,
        }
      : {
          title: `${amount} refunded${to}`,
          body: `Payment ${refund.paymentId}. ${NEXT_STEP[payment.kind]}`,
        }),
    link: '/admin',
    channels: { inApp: true, whatsapp: failed, push: true },
  });
}

/** Razorpay can send a refund's events late, twice or out of order. A refund
 *  still being processed never replaces a result, and of two results the one
 *  Razorpay reported last stands. The platform admins hear of each result
 *  once. The customer's plan and credits are left for an admin to decide. */
export async function recordRefund(
  admin: SupabaseClient,
  refund: RazorpayRefund
): Promise<void> {
  const payment = await findRefundedPayment(admin, refund);
  const { data: added, error } = await admin
    .from('payment_refunds')
    .upsert(
      {
        account_id: payment.accountId,
        razorpay_refund_id: refund.id,
        razorpay_payment_id: refund.paymentId,
        razorpay_order_id: refund.orderId,
        kind: payment.kind,
        status: refund.status,
        status_at: refund.statusAt,
        amount: refund.amount,
        payment_amount: refund.paymentAmount,
        currency: refund.currency,
        refunded_at: refund.refundedAt,
      },
      { onConflict: 'razorpay_refund_id', ignoreDuplicates: true }
    )
    .select('id');
  if (error) throw new Error(`[payment-refunds] ${error.message}`);
  if (refund.status === 'pending') return;

  if (!added?.length) {
    const { data: moved, error: moveError } = await admin
      .from('payment_refunds')
      .update({
        account_id: payment.accountId,
        kind: payment.kind,
        status: refund.status,
        status_at: refund.statusAt,
      })
      .eq('razorpay_refund_id', refund.id)
      .neq('status', refund.status)
      .or(`status.eq.pending,status_at.lte."${refund.statusAt}"`)
      .select('id');
    if (moveError) throw new Error(`[payment-refunds] ${moveError.message}`);
    if (!moved?.length) return;
  }
  await alertAdmins(admin, refund, payment);
}
