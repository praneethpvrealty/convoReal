import type { SupabaseClient } from '@supabase/supabase-js';
import { UserFacingError } from '@/lib/auth/account';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import {
  toRazorpaySubscription,
  type RazorpaySubscription,
} from './paid-subscription';
import type { BillingCycle, Plan, Subscription } from './types';

const NOT_CHARGING_STATUSES = ['created', 'cancelled', 'completed', 'expired'];
const PLAN_CHANGE_STATUSES = ['authenticated', 'active'];

export const SUBSCRIPTION_CHANGE_COLUMNS =
  'plan, status, billing_cycle, razorpay_subscription_id, current_period_end, pending_plan, pending_plan_effective_at, canceled_at';

export type ChangeableSubscription = Pick<
  Subscription,
  | 'plan'
  | 'status'
  | 'billing_cycle'
  | 'razorpay_subscription_id'
  | 'current_period_end'
  | 'pending_plan'
  | 'pending_plan_effective_at'
  | 'canceled_at'
>;

export interface LiveSubscription extends RazorpaySubscription {
  hasScheduledChanges: boolean;
}

export function razorpayPlanEnvKey(plan: Plan, cycle: BillingCycle): string {
  return `RAZORPAY_PLAN_${plan.toUpperCase()}_${cycle.toUpperCase()}`;
}

function refusal(description: string): UserFacingError {
  return /\bupi\b|mandate|payment mode/i.test(description)
    ? new UserFacingError(
        "Your autopay is on UPI or a bank mandate, and Razorpay can't move those to another plan. Switch to Starter at the end of this cycle, then choose the plan you want.",
        409
      )
    : new UserFacingError(
        'Razorpay did not accept this change, so your plan stays as it is. Please try again, or contact us if it keeps happening.',
        502
      );
}

async function callRazorpay(
  subscriptionId: string,
  method: 'GET' | 'POST' | 'PATCH',
  action = '',
  body?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const credentials = getRazorpayCredentials();
  if (!credentials) throw new Error('Razorpay is not configured');
  const auth = Buffer.from(
    `${credentials.keyId}:${credentials.keySecret}`
  ).toString('base64');
  const res = await fetch(
    `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}${action}`,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }
  ).catch((err: unknown) => {
    console.error('[billing] Razorpay could not be reached:', err);
    throw new UserFacingError(
      'Razorpay could not be reached. Please try again in a minute.',
      502
    );
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return json;

  const description = String(
    (json.error as { description?: unknown } | undefined)?.description ?? ''
  );
  console.error(
    `[billing] Razorpay refused ${method} ${logText(subscriptionId)}${action} (${res.status}): ${logText(description)}`
  );
  throw refusal(description);
}

function isBilledByRazorpay(sub: ChangeableSubscription): boolean {
  return (
    !!sub.razorpay_subscription_id &&
    !sub.razorpay_subscription_id.startsWith('sub_mock_') &&
    getRazorpayCredentials() !== null
  );
}

function isCancellationFinal(sub: ChangeableSubscription): boolean {
  return sub.pending_plan === 'starter' && sub.canceled_at !== null;
}

export function assertNotEnding(sub: ChangeableSubscription): void {
  if (sub.status !== 'canceled' && !isCancellationFinal(sub)) return;
  throw new UserFacingError(
    "Your subscription is already set to end with this billing cycle, and Razorpay can't undo that. You can choose a plan again once it ends.",
    409
  );
}

export function assertPlanCanChange(live: LiveSubscription): void {
  if (PLAN_CHANGE_STATUSES.includes(live.status)) return;
  throw new UserFacingError(
    "Your subscription has a payment due or is on hold, and Razorpay can't move it to another plan until that is cleared. Your plan stays as it is.",
    409
  );
}

export async function getLiveSubscription(
  sub: ChangeableSubscription
): Promise<LiveSubscription | null> {
  if (!sub.razorpay_subscription_id || !isBilledByRazorpay(sub)) return null;
  const entity = await callRazorpay(sub.razorpay_subscription_id, 'GET');
  const subscription = toRazorpaySubscription(entity);
  if (NOT_CHARGING_STATUSES.includes(subscription.status)) return null;
  return {
    ...subscription,
    hasScheduledChanges: entity.has_scheduled_changes === true,
  };
}

export async function changeRazorpayPlan(
  subscriptionId: string,
  razorpayPlanId: string,
  when: 'now' | 'cycle_end'
): Promise<void> {
  await callRazorpay(subscriptionId, 'PATCH', '', {
    plan_id: razorpayPlanId,
    quantity: 1,
    schedule_change_at: when,
  });
}

export async function cancelAtCycleEnd(subscriptionId: string): Promise<void> {
  await callRazorpay(subscriptionId, 'POST', '/cancel', {
    cancel_at_cycle_end: 1,
  });
}

async function clearPendingChange(
  admin: SupabaseClient,
  accountId: string
): Promise<void> {
  const { error } = await admin
    .from('subscriptions')
    .update({ pending_plan: null, pending_plan_effective_at: null })
    .eq('account_id', accountId);
  if (error) throw new Error(`[clearPendingChange] ${error.message}`);
}

export async function withdrawScheduledChange(
  admin: SupabaseClient,
  accountId: string,
  live: LiveSubscription | null
): Promise<void> {
  if (live?.hasScheduledChanges) {
    await callRazorpay(live.id, 'POST', '/cancel_scheduled_changes');
  }
  await clearPendingChange(admin, accountId);
}

/** Sends a change in place of the one already scheduled, if any. The earlier
 *  one is withdrawn first and scheduled again when the new one fails. Once it
 *  is due our own plan has moved to it, which Razorpay may not have done yet. */
export async function replaceScheduledChange(
  admin: SupabaseClient,
  accountId: string,
  sub: ChangeableSubscription,
  live: LiveSubscription,
  send: () => Promise<void>
): Promise<void> {
  if (!live.hasScheduledChanges) return send();
  await callRazorpay(live.id, 'POST', '/cancel_scheduled_changes');
  try {
    await send();
  } catch (err) {
    const earlierPlanId =
      process.env[
        razorpayPlanEnvKey(
          sub.pending_plan ?? sub.plan,
          sub.billing_cycle ?? 'monthly'
        )
      ];
    const restored = earlierPlanId
      ? await changeRazorpayPlan(live.id, earlierPlanId, 'cycle_end').then(
          () => true,
          () => false
        )
      : false;
    if (restored) throw err;
    await clearPendingChange(admin, accountId);
    throw new UserFacingError(
      'This change did not go through, and the one you had scheduled before it was withdrawn. You stay on your current plan, so please choose the plan you want again.',
      502
    );
  }
}
