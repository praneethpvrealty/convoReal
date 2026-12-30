import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentGateway } from '@/lib/credits/types';
import { notifyPlatformAdmins } from '@/lib/notifications/platform-admins';
import { refundAmount } from './analytics';
import { isoFromSeconds } from './received-payments';
import type { RefundKind, RefundStatus } from './types';

export interface PaymentRefund {
  gateway: PaymentGateway;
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
  orderId?: string | null;
  amount?: number | null;
}

const GATEWAY_NAME: Record<PaymentGateway, string> = {
  razorpay: 'Razorpay',
  stripe: 'Stripe',
};

const EVENT_STATUS: Record<string, RefundStatus> = {
  'refund.processed': 'processed',
  'refund.failed': 'failed',
};

/** Null when the event does not say which refund or payment it is about. */
export function toRazorpayRefund(
  eventType: string,
  eventCreatedAt: unknown,
  refund: Record<string, unknown> | undefined,
  payment: Record<string, unknown> | undefined
): PaymentRefund | null {
  const id = String(refund?.id ?? '');
  const paymentId = String(refund?.payment_id ?? payment?.id ?? '');
  const amount = Number(refund?.amount);
  if (!id || !paymentId || !(amount > 0)) return null;

  const reported = String(refund?.status ?? '');
  const statusAt = isoFromSeconds(eventCreatedAt) ?? new Date().toISOString();
  return {
    gateway: 'razorpay',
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
    refundedAt: isoFromSeconds(refund?.created_at) ?? statusAt,
  };
}

const STRIPE_STATUS: Record<string, RefundStatus> = {
  succeeded: 'processed',
  failed: 'failed',
  canceled: 'failed',
};

/** Null when the event does not say which payment it is about. */
export function toStripeRefund(
  eventCreatedAt: number,
  refund: Stripe.Refund
): PaymentRefund | null {
  const payment = refund.payment_intent ?? refund.charge;
  const paymentId = typeof payment === 'string' ? payment : payment?.id;
  if (!paymentId) return null;
  const statusAt = isoFromSeconds(eventCreatedAt) ?? new Date().toISOString();
  return {
    gateway: 'stripe',
    id: refund.id,
    paymentId,
    orderId: null,
    status: STRIPE_STATUS[refund.status ?? ''] ?? 'pending',
    statusAt,
    amount: refund.amount,
    paymentAmount: null,
    currency: refund.currency.toUpperCase(),
    refundedAt: isoFromSeconds(refund.created) ?? statusAt,
  };
}

async function findRefundedPayment(
  admin: SupabaseClient,
  { gateway, paymentId, orderId }: PaymentRefund
): Promise<RefundedPayment> {
  const { data: saved, error: savedError } = await admin
    .from('billing_payments')
    .select('account_id, kind, order_id, amount')
    .eq('gateway', gateway)
    .eq('payment_id', paymentId)
    .maybeSingle();
  if (savedError) {
    throw new Error(
      `[payment-refunds] billing_payments: ${savedError.message}`
    );
  }
  if (saved) {
    return {
      accountId: saved.account_id as string,
      kind: saved.kind as RefundKind,
      orderId: saved.order_id as string | null,
      amount: saved.amount as number | null,
    };
  }

  // Payments received before billing_payments existed.
  if (gateway === 'stripe') {
    const { data, error } = await admin
      .from('credit_transactions')
      .select('account_id, gateway_order_id')
      .eq('type', 'purchase')
      .eq('payment_gateway', 'stripe')
      .eq('gateway_payment_id', paymentId)
      .limit(1)
      .maybeSingle();
    if (error) {
      throw new Error(
        `[payment-refunds] credit_transactions: ${error.message}`
      );
    }
    return data
      ? {
          accountId: data.account_id as string,
          kind: 'credit_topup',
          orderId: data.gateway_order_id as string | null,
        }
      : { accountId: null, kind: 'unmatched' };
  }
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
  refund: PaymentRefund,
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
  const gateway = GATEWAY_NAME[refund.gateway];
  await notifyPlatformAdmins({
    type: 'payment_refund',
    ...(failed
      ? {
          title: `A refund of ${amount}${to} failed`,
          body: `The customer has not been paid back. Look up ${refund.id} in the ${gateway} dashboard and ask ${gateway} support before you try again.`,
        }
      : {
          title: `${amount} refunded${to}`,
          body: `Payment ${refund.paymentId}. ${NEXT_STEP[payment.kind]}`,
        }),
    link: '/admin',
    channels: { inApp: true, whatsapp: failed, push: true },
  });
}

/** A refund's events can arrive late, twice or out of order. A refund still
 *  being processed never replaces a result, and of two results the one
 *  reported last stands. The platform admins hear of each result once. The
 *  customer's plan and credits are left for an admin to decide. */
export async function recordRefund(
  admin: SupabaseClient,
  refund: PaymentRefund
): Promise<void> {
  const payment = await findRefundedPayment(admin, refund);
  const { data: added, error } = await admin
    .from('payment_refunds')
    .upsert(
      {
        account_id: payment.accountId,
        gateway: refund.gateway,
        razorpay_refund_id: refund.id,
        razorpay_payment_id: refund.paymentId,
        razorpay_order_id: refund.orderId ?? payment.orderId ?? null,
        kind: payment.kind,
        status: refund.status,
        status_at: refund.statusAt,
        amount: refund.amount,
        payment_amount: refund.paymentAmount ?? payment.amount ?? null,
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
