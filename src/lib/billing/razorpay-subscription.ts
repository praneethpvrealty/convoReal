import type { SupabaseClient } from '@supabase/supabase-js';
import { UserFacingError } from '@/lib/auth/account';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import {
  toRazorpaySubscription,
  type RazorpaySubscription,
} from './paid-subscription';
import { isRazorpaySubscriptionId } from './subscription-id';
import type { BillingCycle, Plan, Subscription } from './types';

const REQUEST_TIMEOUT_MS = 8_000;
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
  /** Null when Razorpay's answer does not say. */
  hasScheduledChanges: boolean | null;
}

export function razorpayPlanEnvKey(plan: Plan, cycle: BillingCycle): string {
  return `RAZORPAY_PLAN_${plan.toUpperCase()}_${cycle.toUpperCase()}`;
}

/** Razorpay gave no usable answer, so the same request can be sent again. */
export class RazorpayUnreachableError extends UserFacingError {
  constructor(
    message = 'Razorpay could not be reached, so nothing was changed. Please try again in a few minutes.'
  ) {
    super(message, 502);
    this.name = 'RazorpayUnreachableError';
  }
}

/** A change was sent and no answer came. Even one that does not show at
 *  Razorpay yet may still be made a little later. */
export class RazorpayUnconfirmedError extends RazorpayUnreachableError {
  constructor(
    message = 'Razorpay did not confirm this change, so it may or may not go through. Please wait about five minutes, then check your plan before trying again.'
  ) {
    super(message);
    this.name = 'RazorpayUnconfirmedError';
  }
}

/** Razorpay answered, and the answer was no. */
export class RazorpayRefusedError extends UserFacingError {
  constructor(
    message = 'Razorpay did not accept this change. If you asked for one earlier that was not confirmed, that one may still go through. Please check your plan and try again, or contact us if it keeps happening.',
    status = 502
  ) {
    super(message, status);
    this.name = 'RazorpayRefusedError';
  }
}

function refusal(
  method: string,
  action: string,
  description: string
): RazorpayRefusedError {
  if (action === '/cancel') {
    return new RazorpayRefusedError(
      'Razorpay did not accept this. If you asked to end your plan before, it may already be set to end with this billing cycle. Please contact us to check before it renews.'
    );
  }
  return method === 'PATCH' && /\bupi\b|mandate|payment mode/i.test(description)
    ? new RazorpayRefusedError(
        "Your autopay is on UPI or a bank mandate, and Razorpay can't move those to another plan. Switch to Starter at the end of this cycle, then choose the plan you want.",
        409
      )
    : new RazorpayRefusedError();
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
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(body ? { body: JSON.stringify(body) } : {}),
    }
  ).catch((err: unknown) => {
    console.error('[billing] Razorpay could not be reached:', err);
    throw new RazorpayUnreachableError();
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return json;

  const description = String(
    (json.error as { description?: unknown } | undefined)?.description ?? ''
  );
  console.error(
    `[billing] Razorpay answered ${res.status} to ${method} ${logText(subscriptionId)}${action}: ${logText(description)}`
  );
  throw res.status >= 500 || res.status === 429
    ? new RazorpayUnreachableError()
    : refusal(method, action, description);
}

export async function readRazorpaySubscription(
  subscriptionId: string
): Promise<LiveSubscription> {
  const entity = await callRazorpay(subscriptionId, 'GET');
  if (typeof entity.status !== 'string') throw new RazorpayUnreachableError();
  const scheduled = entity.has_scheduled_changes;
  return {
    ...toRazorpaySubscription(entity),
    id: subscriptionId,
    hasScheduledChanges: typeof scheduled === 'boolean' ? scheduled : null,
  };
}

/** A reply can be lost after Razorpay made the change, so when none comes the
 *  subscription is read again. Not showing there proves nothing. */
async function confirmIfUnanswered(
  subscriptionId: string,
  sending: Promise<unknown>,
  isMade: (now: LiveSubscription) => boolean | null,
  unconfirmed: RazorpayUnconfirmedError = new RazorpayUnconfirmedError()
): Promise<void> {
  try {
    await sending;
  } catch (err) {
    if (!(err instanceof RazorpayUnreachableError)) throw err;
    const made = await readRazorpaySubscription(subscriptionId).then(
      isMade,
      () => false
    );
    if (!made) throw unconfirmed;
  }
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
  if (!isRazorpaySubscriptionId(sub.razorpay_subscription_id)) return null;
  const live = await readRazorpaySubscription(sub.razorpay_subscription_id);
  return NOT_CHARGING_STATUSES.includes(live.status) ? null : live;
}

export async function changeRazorpayPlan(
  subscriptionId: string,
  razorpayPlanId: string,
  when: 'now' | 'cycle_end'
): Promise<void> {
  await confirmIfUnanswered(
    subscriptionId,
    callRazorpay(subscriptionId, 'PATCH', '', {
      plan_id: razorpayPlanId,
      quantity: 1,
      schedule_change_at: when,
    }),
    (now) =>
      when === 'now' ? now.planId === razorpayPlanId : now.hasScheduledChanges
  );
}

/** Razorpay keeps the subscription active until the cycle ends, so a lost
 *  reply to this one cannot be settled by reading it again. */
export async function cancelAtCycleEnd(subscriptionId: string): Promise<void> {
  await confirmIfUnanswered(
    subscriptionId,
    callRazorpay(subscriptionId, 'POST', '/cancel', { cancel_at_cycle_end: 1 }),
    (now) => now.status === 'cancelled',
    new RazorpayUnconfirmedError(
      'Razorpay did not confirm the cancellation, so your plan may or may not end with this billing cycle. Please contact us to check before it renews.'
    )
  );
}

export async function cancelNow(subscriptionId: string): Promise<void> {
  await callRazorpay(subscriptionId, 'POST', '/cancel', {
    cancel_at_cycle_end: 0,
  });
}

/** Settled by what Razorpay says is scheduled afterwards, not by its reply. */
export async function cancelScheduledChange(
  live: LiveSubscription
): Promise<void> {
  if (live.hasScheduledChanges === false) return;
  const failure = await callRazorpay(
    live.id,
    'POST',
    '/cancel_scheduled_changes'
  ).then(
    () => null,
    (err: unknown) => err
  );
  const now = await readRazorpaySubscription(live.id).catch(() => null);
  if (now?.hasScheduledChanges === false) return;
  throw failure instanceof RazorpayRefusedError && now?.hasScheduledChanges
    ? new RazorpayRefusedError(
        'Razorpay did not withdraw your scheduled change, so it still goes ahead. Please try again, or contact us if it keeps happening.'
      )
    : new RazorpayUnconfirmedError(
        'Razorpay did not confirm that your scheduled change was withdrawn, so it may still take effect. Please wait about five minutes, then try again.'
      );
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
  if (live) await cancelScheduledChange(live);
  await clearPendingChange(admin, accountId);
}

/** Null when Razorpay did not confirm it either way. False, too, when the plan
 *  we would put back is the one Razorpay is already on: the earlier change was
 *  never saved here, so which plan it was for is not known. */
async function restoreScheduledChange(
  sub: ChangeableSubscription,
  live: LiveSubscription
): Promise<boolean | null> {
  const planId =
    process.env[
      razorpayPlanEnvKey(
        sub.pending_plan ?? sub.plan,
        sub.billing_cycle ?? 'monthly'
      )
    ];
  if (!planId || planId === live.planId) return false;
  try {
    await changeRazorpayPlan(live.id, planId, 'cycle_end');
    return true;
  } catch (err) {
    return err instanceof RazorpayUnconfirmedError ? null : false;
  }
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
  await cancelScheduledChange(live);
  try {
    await send();
  } catch (err) {
    const restored = await restoreScheduledChange(sub, live);
    if (restored) throw err;
    await clearPendingChange(admin, accountId);
    throw restored === null || err instanceof RazorpayUnconfirmedError
      ? new RazorpayUnconfirmedError(
          'Razorpay did not confirm this change, and the one you had scheduled before it no longer shows here. Please wait about five minutes, then choose the plan you want again, or contact us to check what will be charged.'
        )
      : new UserFacingError(
          'This change did not go through, and the one you had scheduled before it was withdrawn. You stay on your current plan, so please choose the plan you want again.',
          502
        );
  }
}
