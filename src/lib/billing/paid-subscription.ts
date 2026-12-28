import type { SupabaseClient } from '@supabase/supabase-js';
import { grantSubscriptionCredits } from '@/lib/credits/grant';
import { processReferralConversion } from '@/lib/credits/referral';
import type {
  BillingCycleForCredits,
  SubscriptionPlanForCredits,
} from '@/lib/credits/types';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import { isPaymentDue, isUpgrade } from './plan-config';
import { isRazorpaySubscriptionId } from './subscription-id';
import type {
  BillingCycle,
  Plan,
  Subscription,
  SubscriptionStatus,
} from './types';

const CHECKOUT_LOOKBACK_DAYS = 30;
const CHECKOUTS_CHECKED = 5;
const CLAIM_ATTEMPTS = 4;
const PLAN_CHOICE_EVENTS = [
  'admin_override',
  'canceled',
  'downgrade_scheduled',
  'downgrade_withdrawn',
  'subscription_activated',
  'upgraded',
];

export interface RazorpaySubscription {
  id: string;
  planId: string;
  status: string;
  paidCount: number;
  currentStart: number;
  currentEnd: number;
}

export interface SubscriptionCheckout {
  accountId: string;
  plan: SubscriptionPlanForCredits;
  cycle: BillingCycle;
}

export interface CheckoutActivation {
  activated: boolean;
  fromPlan: Plan;
  plan: Plan;
}

interface SubscriptionHold {
  plan: Plan;
  status: SubscriptionStatus;
  razorpay_subscription_id: string | null;
}

interface CheckoutEventRow {
  account_id: string;
  to_plan: string | null;
  razorpay_event_id: string | null;
  metadata: { cycle?: string } | null;
}

export function isPaidPlan(
  plan: string | null | undefined
): plan is SubscriptionPlanForCredits {
  return plan === 'solo_pro' || plan === 'team' || plan === 'agency';
}

export function toRazorpaySubscription(
  entity: Record<string, unknown>
): RazorpaySubscription {
  return {
    id: String(entity.id ?? ''),
    planId: String(entity.plan_id ?? ''),
    status: String(entity.status ?? ''),
    paidCount: Number(entity.paid_count ?? 0),
    currentStart: Number(entity.current_start ?? 0),
    currentEnd: Number(entity.current_end ?? 0),
  };
}

function toIso(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString();
}

function creditCycle(cycle: BillingCycle): BillingCycleForCredits {
  return cycle === 'quarterly' ? '3month' : cycle;
}

function toCheckout(row: CheckoutEventRow): SubscriptionCheckout | null {
  if (!isPaidPlan(row.to_plan)) return null;
  const cycle = row.metadata?.cycle;
  return {
    accountId: row.account_id,
    plan: row.to_plan,
    cycle: cycle === 'quarterly' || cycle === 'annual' ? cycle : 'monthly',
  };
}

export async function findCheckout(
  admin: SupabaseClient,
  razorpaySubscriptionId: string
): Promise<SubscriptionCheckout | null> {
  const { data, error } = await admin
    .from('subscription_events')
    .select('account_id, to_plan, razorpay_event_id, metadata')
    .eq('event_type', 'subscription_created')
    .eq('razorpay_event_id', razorpaySubscriptionId)
    .maybeSingle();
  if (error) throw new Error(`[findCheckout] ${error.message}`);
  return data ? toCheckout(data as CheckoutEventRow) : null;
}

function paidPeriodRow(
  subscription: RazorpaySubscription,
  changes: Record<string, unknown>
) {
  return {
    ...changes,
    status: 'active',
    razorpay_subscription_id: subscription.id,
    current_period_start: toIso(subscription.currentStart),
    current_period_end: toIso(subscription.currentEnd),
  };
}

export async function recordPaidPeriod(
  admin: SupabaseClient,
  accountId: string,
  subscription: RazorpaySubscription,
  changes: Record<string, unknown>,
  newPeriodChanges: Record<string, unknown> = {}
): Promise<{ isNewPeriod: boolean; periodEnd: string }> {
  const periodEnd = toIso(subscription.currentEnd);
  const { data: moved, error: moveError } = await admin
    .from('subscriptions')
    .update(paidPeriodRow(subscription, { ...changes, ...newPeriodChanges }))
    .eq('account_id', accountId)
    .eq('razorpay_subscription_id', subscription.id)
    .or(`current_period_end.is.null,current_period_end.lt."${periodEnd}"`)
    .select('account_id');
  if (moveError) throw new Error(`[recordPaidPeriod] ${moveError.message}`);
  if (moved?.length) return { isNewPeriod: true, periodEnd };

  const { error } = await admin
    .from('subscriptions')
    .update({ ...changes, status: 'active' })
    .eq('account_id', accountId)
    .eq('razorpay_subscription_id', subscription.id);
  if (error) throw new Error(`[recordPaidPeriod] ${error.message}`);
  return { isNewPeriod: false, periodEnd };
}

/** Our own switch happens on the date a change is due, whether or not Razorpay
 *  made it. A charge for a period past that date, still on the plan being left,
 *  shows it did not. */
export async function missedScheduledChange(
  admin: SupabaseClient,
  accountId: string,
  row: Pick<
    Subscription,
    'plan' | 'pending_plan' | 'pending_plan_effective_at'
  >,
  chargedUntil: number
): Promise<boolean> {
  const wasDue = (at: unknown) =>
    typeof at === 'string' && Date.parse(at) < chargedUntil * 1000;
  if (row.pending_plan) return wasDue(row.pending_plan_effective_at);

  const { data, error } = await admin
    .from('subscription_events')
    .select('event_type, to_plan, metadata')
    .eq('account_id', accountId)
    .in('event_type', PLAN_CHOICE_EVENTS)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`[missedScheduledChange] ${error.message}`);
  return (
    data?.event_type === 'downgrade_scheduled' &&
    data.to_plan === row.plan &&
    wasDue((data.metadata as { effective_at?: unknown } | null)?.effective_at)
  );
}

async function claimForCheckout(
  admin: SupabaseClient,
  accountId: string,
  seen: SubscriptionHold,
  row: Record<string, unknown>
): Promise<boolean> {
  const update = admin
    .from('subscriptions')
    .update(row)
    .eq('account_id', accountId)
    .eq('plan', seen.plan)
    .eq('status', seen.status);
  const { data, error } = await (
    seen.razorpay_subscription_id
      ? update.eq('razorpay_subscription_id', seen.razorpay_subscription_id)
      : update.is('razorpay_subscription_id', null)
  ).select('account_id');
  if (error) throw new Error(`[activateCheckout] ${error.message}`);
  return !!data?.length;
}

/** A subscription whose payments failed starts charging again as soon as its
 *  card is changed, so one that was replaced has to be cancelled. */
async function cancelReplacedSubscription(
  admin: SupabaseClient,
  accountId: string,
  subscriptionId: string
): Promise<void> {
  const { error } = await admin.from('subscription_cancellations').insert({
    account_id: accountId,
    razorpay_subscription_id: subscriptionId,
  });
  if (error && error.code !== '23505') {
    console.error(
      `[billing] ${logText(subscriptionId)} of account ${accountId} was replaced after its payments failed and could not be queued; cancel it in Razorpay:`,
      error
    );
  }
}

export async function grantPaidPeriodCredits(
  accountId: string,
  plan: SubscriptionPlanForCredits,
  cycle: BillingCycle,
  periodEnd: string
): Promise<void> {
  await grantSubscriptionCredits(accountId, plan, creditCycle(cycle), {
    isNewCycle: true,
    periodEnd,
  }).catch((err) =>
    console.error('[billing] grantSubscriptionCredits failed:', err)
  );
}

export async function convertReferral(
  accountId: string,
  plan: SubscriptionPlanForCredits
): Promise<void> {
  await processReferralConversion(accountId, plan).catch((err) =>
    console.error('[billing] processReferralConversion failed:', err)
  );
}

export async function activateCheckout(
  admin: SupabaseClient,
  checkout: SubscriptionCheckout,
  subscription: RazorpaySubscription
): Promise<CheckoutActivation> {
  const { accountId, plan, cycle } = checkout;
  const changes = {
    plan,
    billing_cycle: cycle,
    razorpay_plan_id: subscription.planId,
    pending_plan: null,
    pending_plan_effective_at: null,
    canceled_at: null,
  };

  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const { data, error } = await admin
      .from('subscriptions')
      .select('plan, status, razorpay_subscription_id')
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw new Error(`[activateCheckout] ${error.message}`);

    if (!data) {
      const { error: insertError } = await admin
        .from('subscriptions')
        .insert({ account_id: accountId, plan: 'starter', status: 'active' });
      if (insertError && insertError.code !== '23505') {
        throw new Error(`[activateCheckout] ${insertError.message}`);
      }
      continue;
    }

    const seen = data as SubscriptionHold;
    const fromPlan = seen.plan;
    const heldBy = seen.razorpay_subscription_id;

    if (heldBy === subscription.id) {
      const { isNewPeriod, periodEnd } = await recordPaidPeriod(
        admin,
        accountId,
        subscription,
        changes
      );
      if (isNewPeriod) {
        await grantPaidPeriodCredits(accountId, plan, cycle, periodEnd);
      }
      await convertReferral(accountId, plan);
      return { activated: true, fromPlan, plan };
    }

    if (heldBy && seen.status === 'active' && !isUpgrade(fromPlan, plan)) {
      console.error(
        `[billing] account ${accountId} paid for ${plan} on ${logText(subscription.id)} while already on ${fromPlan} through ${heldBy}; refund or cancel one of them in Razorpay`
      );
      return { activated: false, fromPlan, plan: fromPlan };
    }

    const claimed = await claimForCheckout(
      admin,
      accountId,
      seen,
      paidPeriodRow(subscription, changes)
    );
    if (!claimed) continue;

    if (isPaymentDue(seen.status) && isRazorpaySubscriptionId(heldBy)) {
      await cancelReplacedSubscription(admin, accountId, heldBy);
    }
    await grantPaidPeriodCredits(
      accountId,
      plan,
      cycle,
      toIso(subscription.currentEnd)
    );
    await convertReferral(accountId, plan);
    return { activated: true, fromPlan, plan };
  }
  throw new Error(
    `[activateCheckout] account ${accountId} kept changing while starting ${plan}`
  );
}

async function fetchRazorpaySubscription(
  subscriptionId: string
): Promise<RazorpaySubscription | null> {
  const credentials = getRazorpayCredentials();
  if (!credentials) return null;
  const auth = Buffer.from(
    `${credentials.keyId}:${credentials.keySecret}`
  ).toString('base64');
  const res = await fetch(
    `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { headers: { Authorization: `Basic ${auth}` } }
  );
  if (!res.ok) {
    console.error(
      `[billing] Razorpay returned ${res.status} for subscription ${subscriptionId}`
    );
    return null;
  }
  return toRazorpaySubscription(await res.json());
}

export async function confirmPaidCheckout(
  admin: SupabaseClient,
  accountId: string
): Promise<Plan | null> {
  const { data: current, error: currentError } = await admin
    .from('subscriptions')
    .select('razorpay_subscription_id')
    .eq('account_id', accountId)
    .maybeSingle();
  if (currentError) {
    throw new Error(`[confirmPaidCheckout] ${currentError.message}`);
  }

  const since = new Date();
  since.setDate(since.getDate() - CHECKOUT_LOOKBACK_DAYS);
  const { data: events, error } = await admin
    .from('subscription_events')
    .select('account_id, to_plan, razorpay_event_id, metadata')
    .eq('account_id', accountId)
    .eq('event_type', 'subscription_created')
    .not('razorpay_event_id', 'is', null)
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false })
    .limit(CHECKOUTS_CHECKED);
  if (error) throw new Error(`[confirmPaidCheckout] ${error.message}`);

  for (const event of (events ?? []) as CheckoutEventRow[]) {
    const checkout = toCheckout(event);
    const subscriptionId = event.razorpay_event_id;
    if (
      !checkout ||
      !subscriptionId ||
      subscriptionId === current?.razorpay_subscription_id
    ) {
      continue;
    }
    const subscription = await fetchRazorpaySubscription(subscriptionId);
    if (
      !subscription ||
      subscription.status !== 'active' ||
      subscription.paidCount < 1 ||
      !subscription.currentEnd
    ) {
      continue;
    }
    const result = await activateCheckout(admin, checkout, subscription);
    if (!result.activated) continue;

    const { error: auditError } = await admin
      .from('subscription_events')
      .insert({
        account_id: accountId,
        event_type: 'subscription_activated',
        from_plan: result.fromPlan,
        to_plan: result.plan,
        metadata: {
          source: 'razorpay_check',
          razorpay_subscription_id: subscription.id,
        },
      });
    if (auditError) {
      console.error('[billing] audit row not saved:', auditError);
    }
    return result.plan;
  }
  return null;
}
