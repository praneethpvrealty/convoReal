import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { Plan } from '@/lib/billing/types';
import {
  recordFailedRenewal,
  RENEWAL_COLUMNS,
  type RenewingSubscription,
} from '@/lib/billing/failed-renewal';
import {
  activateCheckout,
  convertReferral,
  findCheckout,
  grantPaidPeriodCredits,
  isPaidPlan,
  missedScheduledChange,
  recordPaidPeriod,
  toRazorpaySubscription,
} from '@/lib/billing/paid-subscription';
import { recordRefund, toRazorpayRefund } from '@/lib/billing/payment-refunds';
import { isPaymentDue } from '@/lib/billing/plan-config';
import {
  savePayment,
  toRazorpayPayment,
  type PaymentFacts,
  type PaymentOwner,
} from '@/lib/billing/received-payments';
import { creditPurchase } from '@/lib/credits/grant';
import { logText } from '@/lib/whatsapp/inbound/log-text';

// POST /api/billing/razorpay-webhook
// Receives Razorpay subscription and refund events and one-time payments for
// marketplace items and credit top-ups. Updates our DB accordingly.
// No auth — verified via HMAC-SHA256 signature.
// Register this URL in Razorpay Dashboard → Settings → Webhooks.

function verifyRazorpaySignature(
  body: string,
  signature: string,
  secret: string
): boolean {
  const expected = crypto
    .createHmac('sha256', secret)
    .update(body)
    .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  // Bail if lengths differ — timingSafeEqual throws otherwise.
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The last step for a payment, so a failure here holds nothing back from the
 *  customer. It answers 500, and when Razorpay sends the event again every
 *  earlier step is skipped or repeats harmlessly. */
async function acknowledgePayment(
  admin: ReturnType<typeof supabaseAdmin>,
  owner: PaymentOwner,
  payment: PaymentFacts | null
): Promise<NextResponse> {
  if (payment) {
    try {
      await savePayment(admin, owner, payment);
    } catch (err) {
      console.error('[razorpay-webhook] payment not saved:', err);
      return NextResponse.json({ error: 'Payment not saved' }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}

async function handleMarketplacePayment(
  admin: ReturnType<typeof supabaseAdmin>,
  orderId: string,
  paymentId: string,
  payment: PaymentFacts | null
): Promise<NextResponse | null> {
  const { data: accountItem, error: lookupError } = await admin
    .from('account_marketplace_items')
    .select(
      'id, account_id, marketplace_item_id, status, flow_id, razorpay_payment_id'
    )
    .eq('razorpay_order_id', orderId)
    .maybeSingle();
  if (lookupError) {
    console.error('[razorpay-webhook] marketplace lookup failed:', lookupError);
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 });
  }

  if (!accountItem) return null;
  const owner: PaymentOwner = {
    accountId: accountItem.account_id,
    kind: 'marketplace',
  };

  // Razorpay sends both payment.captured and order.paid, and may redeliver
  // either. The buyer may have paused or deleted the flow since.
  if (
    accountItem.status === 'enabled' &&
    accountItem.razorpay_payment_id === paymentId
  ) {
    return acknowledgePayment(admin, owner, payment);
  }

  // Every step can run again, so a failure answers 500 for Razorpay to retry.
  // Once the purchase is saved the buyer can also press Enable themselves.
  const failed = (step: string, error: unknown) => {
    console.error(`[razorpay-webhook] marketplace ${step} failed:`, error);
    return NextResponse.json({ error: 'Activation failed' }, { status: 500 });
  };

  const { error: purchaseError } = await admin
    .from('account_marketplace_items')
    .update({
      status: 'purchased',
      purchased_at: new Date().toISOString(),
      razorpay_payment_id: paymentId,
    })
    .eq('id', accountItem.id);
  if (purchaseError) return failed('purchase', purchaseError);

  // The workspace gets the flow only now that it is paid for.
  let flowId = accountItem.flow_id;
  if (!flowId) {
    const { error: copyError } = await admin.rpc(
      'provision_marketplace_item_for_account',
      {
        p_marketplace_item_id: accountItem.marketplace_item_id,
        p_account_id: accountItem.account_id,
      }
    );
    if (copyError) return failed('copy', copyError);
    const { data: copied, error: copiedError } = await admin
      .from('account_marketplace_items')
      .select('flow_id')
      .eq('id', accountItem.id)
      .maybeSingle();
    flowId = copied?.flow_id ?? null;
    if (!flowId) return failed('copy', copiedError ?? 'no flow was made');
  }

  // Auto-activate the flow copy so the user doesn't need a second click.
  const { error: flowError } = await admin
    .from('flows')
    .update({ status: 'active' })
    .eq('id', flowId);
  if (flowError) return failed('activation', flowError);

  const { error: enabledError } = await admin
    .from('account_marketplace_items')
    .update({ status: 'enabled' })
    .eq('id', accountItem.id);
  if (enabledError) return failed('status', enabledError);

  console.log(
    '[razorpay-webhook] Marketplace item enabled for order:',
    orderId
  );
  return acknowledgePayment(admin, owner, payment);
}

/** Adds the credits, then marks the order paid, which is what Admin → Billing
 *  counts as revenue. Both can run again, so a failure answers 500 for Razorpay
 *  to retry. Null when the order is not a top-up. */
async function handleCreditTopupPayment(
  admin: ReturnType<typeof supabaseAdmin>,
  orderId: string,
  paymentId: string,
  payment: PaymentFacts | null
): Promise<NextResponse | null> {
  const { data: order, error: lookupError } = await admin
    .from('razorpay_orders')
    .select('account_id, package_key, currency')
    .eq('order_id', orderId)
    .maybeSingle();
  if (lookupError) {
    console.error('[razorpay-webhook] top-up lookup failed:', lookupError);
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 });
  }
  if (!order) return null;

  try {
    const result = await creditPurchase({
      accountId: order.account_id,
      packageKey: order.package_key,
      gateway: 'razorpay',
      gatewayOrderId: orderId,
      gatewayPaymentId: paymentId,
      currency: order.currency,
    });
    const { error: paidError } = await admin
      .from('razorpay_orders')
      .update({ status: 'paid', payment_id: paymentId })
      .eq('order_id', orderId);
    if (paidError) throw new Error(`order not saved: ${paidError.message}`);
    console.log('[razorpay-webhook] credit top-up:', { orderId, ...result });
  } catch (err) {
    console.error('[razorpay-webhook] credit top-up failed:', err);
    return NextResponse.json({ error: 'Top-up failed' }, { status: 500 });
  }
  return acknowledgePayment(
    admin,
    { accountId: order.account_id, kind: 'credit_topup' },
    payment
  );
}

// Maps Razorpay plan IDs back to our internal plan name.
// Built from the same env vars used in create-subscription.
function planFromRazorpayPlanId(rzPlanId: string): Plan | null {
  const plans: Plan[] = ['solo_pro', 'team', 'agency'];
  const cycles = ['monthly', 'quarterly', 'annual'];
  for (const plan of plans) {
    for (const cycle of cycles) {
      const key = `RAZORPAY_PLAN_${plan.toUpperCase()}_${cycle.toUpperCase()}`;
      if (process.env[key] === rzPlanId) return plan;
    }
  }
  return null;
}

// Same env-var convention as planFromRazorpayPlanId — the billing
// cycle isn't a field on the Razorpay subscription entity itself,
// it's implied by which RAZORPAY_PLAN_*_{MONTHLY|QUARTERLY|ANNUAL} env var
// matches this plan_id. Defaults to 'monthly' (0% commitment bonus)
// when unmatched, so an unrecognized plan_id never over-grants.
function cycleFromRazorpayPlanId(
  rzPlanId: string
): 'monthly' | 'quarterly' | 'annual' {
  const plans: Plan[] = ['solo_pro', 'team', 'agency'];
  const cycles: ('monthly' | 'quarterly' | 'annual')[] = [
    'monthly',
    'quarterly',
    'annual',
  ];
  for (const plan of plans) {
    for (const cycle of cycles) {
      const key = `RAZORPAY_PLAN_${plan.toUpperCase()}_${cycle.toUpperCase()}`;
      if (process.env[key] === rzPlanId) return cycle;
    }
  }
  return 'monthly';
}

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('[razorpay-webhook] RAZORPAY_WEBHOOK_SECRET not set');
    return NextResponse.json(
      { error: 'Webhook secret not configured' },
      { status: 500 }
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get('x-razorpay-signature') ?? '';

  if (!verifyRazorpaySignature(rawBody, signature, webhookSecret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: {
    event: string;
    id?: string;
    created_at?: number;
    payload: Record<string, unknown>;
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const admin = supabaseAdmin();
  const eventType: string = event.event;
  const payload = event.payload as Record<string, Record<string, unknown>>;

  // One-time payments are under payload.payment.entity, with their order_id.
  const payment = payload?.payment?.entity as
    Record<string, unknown> | undefined;
  if (eventType.startsWith('refund.')) {
    const refund = toRazorpayRefund(
      eventType,
      event.created_at,
      payload?.refund?.entity as Record<string, unknown> | undefined,
      payment
    );
    if (!refund) {
      console.warn('[razorpay-webhook] refund event without a refund');
      return NextResponse.json({ received: true });
    }
    try {
      await recordRefund(admin, refund);
    } catch (err) {
      console.error('[razorpay-webhook] refund not recorded:', err);
      return NextResponse.json(
        { error: 'Refund not recorded' },
        { status: 500 }
      );
    }
    return NextResponse.json({ received: true });
  }
  if (
    payment &&
    (eventType === 'payment.captured' || eventType === 'order.paid')
  ) {
    // Our own order says what was bought: Razorpay does not promise to copy an
    // order's notes to its payment.
    const orderId = String(payment.order_id ?? '');
    const paymentId = String(payment.id ?? '');
    const facts = toRazorpayPayment(payment);
    const handled =
      orderId &&
      ((await handleCreditTopupPayment(admin, orderId, paymentId, facts)) ??
        (await handleMarketplacePayment(admin, orderId, paymentId, facts)));
    if (handled) return handled;
    // A subscription's charge has an invoice and arrives as its own event.
    if (!payment.invoice_id) {
      console.error(
        `[razorpay-webhook] payment ${logText(paymentId)} is for no order here, perhaps of a workspace deleted since; check it in Razorpay and refund it if so`
      );
    }
    return NextResponse.json({ received: true });
  }

  // Subscription events are under payload.subscription.entity.
  const sub = payload?.subscription?.entity as
    Record<string, unknown> | undefined;
  if (!sub) {
    // Not a subscription event and not a one-time payment — acknowledge.
    return NextResponse.json({ received: true });
  }

  const rzSubId: string = String(sub.id);

  // Prefer Razorpay's event id; id-less redeliveries still have a stable
  // per-charge payment id. Never deduplicate on the subscription id because
  // it repeats across renewals and would drop a legitimate later charge.
  const paymentId = payment?.id ? String(payment.id) : null;
  const dedupRef = event.id || paymentId;
  // An activation can come with a payment that only authorised the card.
  const charge =
    eventType === 'subscription.charged' ||
    (eventType === 'subscription.activated' && payment?.status === 'captured')
      ? toRazorpayPayment(payment, rzSubId)
      : null;
  if (dedupRef) {
    const { data: existingEvent } = await admin
      .from('subscription_events')
      .select('id, account_id')
      .eq('razorpay_event_id', dedupRef)
      .maybeSingle();

    if (existingEvent) {
      console.log(
        `[razorpay-webhook] Subscription event ${dedupRef} already processed.`
      );
      return acknowledgePayment(
        admin,
        { accountId: existingEvent.account_id, kind: 'subscription' },
        charge
      );
    }
  }

  const subscription = toRazorpaySubscription(sub);
  // The column is unique and the bare subscription id is already the
  // checkout row's, so an id-less event names its kind and period.
  const auditRef =
    dedupRef || `${eventType}:${rzSubId}:${subscription.currentEnd}`;

  // Look up our account by the Razorpay subscription ID
  const { data: ourSub, error: subError } = await admin
    .from('subscriptions')
    .select(
      `${RENEWAL_COLUMNS}, razorpay_plan_id, pending_plan, pending_plan_effective_at`
    )
    .eq('razorpay_subscription_id', rzSubId)
    .maybeSingle();
  if (subError) {
    console.error('[razorpay-webhook] subscription lookup failed:', subError);
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 });
  }

  if (!ourSub) {
    // Not on any account yet: a checkout that was opened, and only a charge
    // turns it into a plan. A failure answers 500 so Razorpay retries.
    try {
      const checkout = await findCheckout(admin, rzSubId);
      if (!checkout) {
        // Usually a workspace deleted since: there is nothing to update, and
        // an error would only have Razorpay send the event again.
        if (eventType === 'subscription.charged') {
          console.error(
            `[razorpay-webhook] payment ${logText(paymentId)} on ${logText(rzSubId)} belongs to no workspace; refund it in Razorpay and check the subscription is cancelled`
          );
        } else {
          console.warn(
            '[razorpay-webhook] Unknown subscription:',
            logText(rzSubId)
          );
        }
        return NextResponse.json({ received: true });
      }
      const charged =
        eventType === 'subscription.charged' ||
        (eventType === 'subscription.activated' && subscription.paidCount > 0);
      if (!charged) return NextResponse.json({ received: true });

      const result = await activateCheckout(admin, checkout, subscription);
      const { error: auditError } = await admin
        .from('subscription_events')
        .insert({
          account_id: checkout.accountId,
          event_type: 'payment_succeeded',
          from_plan: result.fromPlan,
          to_plan: result.plan,
          razorpay_event_id: auditRef,
          metadata: {
            amount: payment?.amount,
            razorpay_event: eventType,
            ...(result.activated ? {} : { duplicate_subscription: rzSubId }),
          },
        });
      if (auditError) {
        console.error('[razorpay-webhook] audit row not saved:', auditError);
      }
      return acknowledgePayment(
        admin,
        { accountId: checkout.accountId, kind: 'subscription' },
        charge
      );
    } catch (err) {
      console.error('[razorpay-webhook] activation failed:', err);
      return NextResponse.json({ error: 'Activation failed' }, { status: 500 });
    }
  }

  const { account_id, plan: currentPlan } = ourSub;

  switch (eventType) {
    case 'subscription.activated': {
      // Once a subscription has paid, or failed to, this only says it is active
      // again. A card changed after Razorpay gave up sends it with nothing
      // charged, and what is charged arrives as subscription.charged.
      if (ourSub.current_period_end || isPaymentDue(ourSub.status)) break;
      const newPlan =
        planFromRazorpayPlanId(subscription.planId) ?? currentPlan;
      const { isNewPeriod, periodEnd } = await recordPaidPeriod(
        admin,
        account_id,
        subscription,
        { plan: newPlan, razorpay_plan_id: subscription.planId }
      );

      await admin.from('subscription_events').insert({
        account_id,
        event_type: 'payment_succeeded',
        from_plan: currentPlan,
        to_plan: newPlan,
        razorpay_event_id: auditRef,
        metadata: { razorpay_event: eventType },
      });

      // Razorpay sends both activated and charged for one payment, and may
      // redeliver either, so credits follow the paid period and not the event.
      if (isPaidPlan(newPlan)) {
        if (isNewPeriod) {
          await grantPaidPeriodCredits(
            account_id,
            newPlan,
            cycleFromRazorpayPlanId(subscription.planId),
            periodEnd
          );
        }
        await convertReferral(account_id, newPlan);
      }
      break;
    }

    case 'subscription.charged': {
      // A plan change scheduled for the cycle end arrives as the first charge
      // on another Razorpay plan. Only a later period may move the plan: a
      // charge delivered late still names the plan it was made on. One still
      // on the old plan means the change was never made there, so the account
      // keeps the plan it paid for.
      const paidPlan = planFromRazorpayPlanId(subscription.planId);
      const missed =
        paidPlan !== null &&
        subscription.planId === ourSub.razorpay_plan_id &&
        (await missedScheduledChange(
          admin,
          account_id,
          ourSub,
          subscription.currentEnd
        ));
      // A failed payment took the plan away, and this one brings it back.
      const lapsed = ourSub.status === 'past_due';
      if (lapsed && !paidPlan) {
        console.error(
          `[razorpay-webhook] account ${account_id} paid on ${logText(rzSubId)} after its plan lapsed, but ${logText(subscription.planId)} is not one of our plans; set its plan by hand`
        );
      }
      const chargedPlan =
        missed || lapsed || subscription.planId !== ourSub.razorpay_plan_id
          ? paidPlan
          : null;
      const { isNewPeriod, periodEnd } = await recordPaidPeriod(
        admin,
        account_id,
        subscription,
        {},
        chargedPlan
          ? {
              plan: chargedPlan,
              razorpay_plan_id: subscription.planId,
              pending_plan: null,
              pending_plan_effective_at: null,
              ...(missed ? { canceled_at: null } : {}),
            }
          : {}
      );
      const plan: Plan = isNewPeriod && chargedPlan ? chargedPlan : currentPlan;

      await admin.from('subscription_events').insert({
        account_id,
        event_type: 'payment_succeeded',
        from_plan: currentPlan,
        to_plan: plan,
        razorpay_event_id: auditRef,
        metadata: { amount: payment?.amount, razorpay_event: eventType },
      });

      if (isPaidPlan(plan) && isNewPeriod) {
        await grantPaidPeriodCredits(
          account_id,
          plan,
          cycleFromRazorpayPlanId(subscription.planId),
          periodEnd
        );
      }
      break;
    }

    case 'subscription.pending':
    case 'subscription.halted': {
      try {
        await recordFailedRenewal(admin, ourSub as RenewingSubscription);
      } catch (err) {
        console.error('[razorpay-webhook] failed payment not recorded:', err);
        return NextResponse.json(
          { error: 'Failed payment not recorded' },
          { status: 500 }
        );
      }
      break;
    }

    case 'subscription.cancelled':
    case 'subscription.canceled': {
      await admin
        .from('subscriptions')
        .update({
          status: 'canceled',
          canceled_at: new Date().toISOString(),
        })
        .eq('account_id', account_id);

      await admin.from('subscription_events').insert({
        account_id,
        event_type: 'canceled',
        from_plan: currentPlan,
        to_plan: 'starter',
        razorpay_event_id: auditRef,
        metadata: { razorpay_event: eventType },
      });
      break;
    }

    case 'subscription.completed': {
      // Annual plan completed — treat same as canceled unless they renew
      await admin
        .from('subscriptions')
        .update({ status: 'canceled' })
        .eq('account_id', account_id);
      break;
    }

    default:
      // Unhandled event type — acknowledge and log
      console.log('[razorpay-webhook] Unhandled event:', eventType);
  }

  return acknowledgePayment(
    admin,
    { accountId: account_id, kind: 'subscription' },
    charge
  );
}
