import type { SupabaseClient } from '@supabase/supabase-js';
import { subDays } from 'date-fns';
import { createNotification } from '@/lib/notifications/create';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import { isPaidPlan } from './paid-subscription';
import { PLAN_CONFIG } from './plan-config';
import { readRazorpaySubscription } from './razorpay-subscription';
import { isRazorpaySubscriptionId } from './subscription-id';
import type { Plan, Subscription, SubscriptionStatus } from './types';

const BATCH_SIZE = 20;

export const RENEWAL_COLUMNS =
  'account_id, plan, status, razorpay_subscription_id, current_period_end';

export type RenewingSubscription = Pick<
  Subscription,
  'account_id' | 'plan' | 'status' | 'current_period_end'
> & { razorpay_subscription_id: string };

/** An admin who set the plan after the paid period ended knew it was unpaid. */
async function setByAdminSince(
  admin: SupabaseClient,
  sub: RenewingSubscription
): Promise<boolean> {
  const overrides = admin
    .from('subscription_events')
    .select('id')
    .eq('account_id', sub.account_id)
    .eq('event_type', 'admin_override');
  const { data, error } = await (
    sub.current_period_end
      ? overrides.gt('created_at', sub.current_period_end)
      : overrides
  ).limit(1);
  if (error) throw new Error(`[setByAdminSince] ${error.message}`);
  return !!data?.length;
}

/** True while the paid period or a service credit still runs. */
async function hasTimeLeft(
  admin: SupabaseClient,
  accountId: string
): Promise<boolean> {
  const { data, error } = await admin
    .from('account_plan_limits')
    .select('effective_period_end')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new Error(`[hasTimeLeft] ${error.message}`);
  const until = (data as { effective_period_end: string | null } | null)
    ?.effective_period_end;
  return !!until && Date.parse(until) > Date.now();
}

async function notifyOwner(
  admin: SupabaseClient,
  accountId: string,
  plan: Plan,
  status: SubscriptionStatus
): Promise<void> {
  const { data, error } = await admin
    .from('accounts')
    .select('owner_user_id')
    .eq('id', accountId)
    .maybeSingle();
  if (error || !data?.owner_user_id) {
    console.error('[billing] no owner to tell about a failed payment:', error);
    return;
  }
  const { name } = PLAN_CONFIG[plan];
  await createNotification({
    accountId,
    userId: data.owner_user_id as string,
    type: 'payment_failed',
    ...(status === 'past_due'
      ? {
          title: `Your ${name} plan has ended`,
          body: 'Your renewal payment did not go through, so your workspace is now on Starter. You can start a plan again in Billing.',
        }
      : {
          title: 'Your renewal payment did not go through',
          body: `You keep your ${name} plan while Razorpay tries again over the next few days. To fix it now, use the link in Razorpay's email to pay or change your card.`,
        }),
    link: '/settings?tab=billing',
    channels: { inApp: true, whatsapp: false, push: true },
  });
}

/** Razorpay can report these late, twice or out of order, so its own status
 *  decides and not the event. While it retries (`pending`) the account keeps
 *  its plan; once it gives up (`halted`) the account moves to Starter. Only a
 *  charge brings the plan back. */
export async function recordFailedRenewal(
  admin: SupabaseClient,
  sub: RenewingSubscription
): Promise<SubscriptionStatus> {
  if (
    !isPaidPlan(sub.plan) ||
    sub.status === 'past_due' ||
    sub.status === 'canceled'
  ) {
    return sub.status;
  }
  const live = await readRazorpaySubscription(sub.razorpay_subscription_id);
  if (live.status !== 'pending' && live.status !== 'halted') return sub.status;
  if (await setByAdminSince(admin, sub)) return sub.status;

  const status =
    live.status === 'halted' && !(await hasTimeLeft(admin, sub.account_id))
      ? 'past_due'
      : 'grace_period';
  if (status === sub.status) return status;

  const plan = status === 'past_due' ? 'starter' : sub.plan;
  const update = admin
    .from('subscriptions')
    .update({ status, plan })
    .eq('account_id', sub.account_id)
    .eq('razorpay_subscription_id', sub.razorpay_subscription_id)
    .eq('plan', sub.plan)
    .eq('status', sub.status);
  const { data, error } = await (
    sub.current_period_end
      ? update.eq('current_period_end', sub.current_period_end)
      : update.is('current_period_end', null)
  ).select('account_id');
  if (error) throw new Error(`[recordFailedRenewal] ${error.message}`);
  if (!data?.length) return sub.status;

  const { error: auditError } = await admin.from('subscription_events').insert({
    account_id: sub.account_id,
    event_type: 'payment_failed',
    from_plan: sub.plan,
    to_plan: plan,
    metadata: {
      razorpay_status: live.status,
      razorpay_subscription_id: sub.razorpay_subscription_id,
    },
  });
  if (auditError) {
    console.error('[billing] audit row not saved:', auditError);
  }
  await notifyOwner(admin, sub.account_id, sub.plan, status);
  return status;
}

/** Catches a failure Razorpay never told us about: a paid period that ended
 *  over a day ago with no charge for the next one. */
export async function checkOverdueRenewals(
  admin: SupabaseClient
): Promise<{ checked: number; changed: number; failed: number }> {
  const { data, error } = await admin
    .from('subscriptions')
    .select(RENEWAL_COLUMNS)
    .in('status', ['active', 'trialing', 'grace_period'])
    .in('plan', ['solo_pro', 'team', 'agency'])
    .not('razorpay_subscription_id', 'is', null)
    .not('razorpay_subscription_id', 'like', 'sub_mock_%')
    .lt('current_period_end', subDays(new Date(), 1).toISOString())
    .order('updated_at', { ascending: true })
    .limit(BATCH_SIZE);
  if (error) throw new Error(`[checkOverdueRenewals] ${error.message}`);

  const overdue = ((data ?? []) as RenewingSubscription[]).filter((sub) =>
    isRazorpaySubscriptionId(sub.razorpay_subscription_id)
  );
  if (overdue.length === 0) return { checked: 0, changed: 0, failed: 0 };

  // To the back of the line, so plans that never change cannot hide another.
  const { error: turnError } = await admin
    .from('subscriptions')
    .update({ updated_at: new Date().toISOString() })
    .in(
      'account_id',
      overdue.map((sub) => sub.account_id)
    );
  if (turnError) {
    throw new Error(`[checkOverdueRenewals] ${turnError.message}`);
  }

  const results = await Promise.all(
    overdue.map((sub) =>
      recordFailedRenewal(admin, sub).then(
        (status) => (status === sub.status ? 'same' : 'changed'),
        (err: unknown) => {
          console.error(
            `[billing] ${logText(sub.razorpay_subscription_id)} of account ${sub.account_id} is overdue and could not be checked:`,
            err
          );
          return 'failed';
        }
      )
    )
  );
  const count = (result: string) => results.filter((r) => r === result).length;
  return {
    checked: overdue.length,
    changed: count('changed'),
    failed: count('failed'),
  };
}
