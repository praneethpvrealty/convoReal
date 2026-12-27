import { NextResponse } from 'next/server';
import {
  requireRole,
  toErrorResponse,
  type AccountContext,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getPlanLimits } from '@/lib/billing/gates';
import { withPlanChangeClaim } from '@/lib/billing/plan-change-claim';
import {
  SUBSCRIPTION_CHANGE_COLUMNS,
  assertNotEnding,
  cancelAtCycleEnd,
  getLiveSubscription,
  replaceScheduledChange,
  type ChangeableSubscription,
} from '@/lib/billing/razorpay-subscription';

export const maxDuration = 60;

// POST /api/billing/cancel
// Cancels the subscription at end of current billing cycle.
// Account reverts to Starter when the period ends.
export async function POST() {
  try {
    const ctx = await requireRole('owner');
    return await withPlanChangeClaim(
      supabaseAdmin(),
      ctx.accountId,
      'starter',
      () => cancelPlan(ctx)
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

async function cancelPlan(ctx: AccountContext): Promise<NextResponse> {
  const limits = await getPlanLimits(ctx);
  if (limits.plan === 'starter') {
    return NextResponse.json(
      { error: 'No active subscription to cancel' },
      { status: 400 }
    );
  }

  const { data: sub } = await ctx.supabase
    .from('subscriptions')
    .select(SUBSCRIPTION_CHANGE_COLUMNS)
    .eq('account_id', ctx.accountId)
    .maybeSingle();

  if (!sub) {
    return NextResponse.json(
      { error: 'No subscription found' },
      { status: 404 }
    );
  }

  const current = sub as ChangeableSubscription;
  assertNotEnding(current);
  const admin = supabaseAdmin();
  const live = await getLiveSubscription(current);
  if (live) {
    await replaceScheduledChange(admin, ctx.accountId, current, live, () =>
      cancelAtCycleEnd(live.id)
    );
  }

  const { error: saveError } = await admin
    .from('subscriptions')
    .update({
      status: 'canceled',
      canceled_at: new Date().toISOString(),
      pending_plan: null,
      pending_plan_effective_at: null,
    })
    .eq('account_id', ctx.accountId);
  if (saveError) {
    console.error('[billing/cancel] cancellation not saved:', saveError);
    return NextResponse.json(
      {
        error: live
          ? 'Razorpay has your cancellation and your plan ends with this billing cycle, but we could not show it here. You do not need to cancel again.'
          : 'Your cancellation could not be saved. Please try again.',
      },
      { status: 500 }
    );
  }

  const { error: auditError } = await admin.from('subscription_events').insert({
    account_id: ctx.accountId,
    event_type: 'canceled',
    from_plan: limits.plan,
    to_plan: 'starter',
    metadata: { effective_at: sub.current_period_end },
  });
  if (auditError) {
    console.error('[billing/cancel] audit row not saved:', auditError);
  }

  return NextResponse.json({
    success: true,
    message: `Subscription canceled. You retain access until ${new Date(sub.current_period_end ?? Date.now()).toLocaleDateString('en-IN')}.`,
  });
}
