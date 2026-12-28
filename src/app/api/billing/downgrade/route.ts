import { NextRequest, NextResponse } from 'next/server';
import {
  requireRole,
  toErrorResponse,
  type AccountContext,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getPlanLimits } from '@/lib/billing/gates';
import { withPlanChangeClaim } from '@/lib/billing/plan-change-claim';
import {
  PLAN_CONFIG,
  PLAN_ORDER,
  isDowngrade,
} from '@/lib/billing/plan-config';
import {
  SUBSCRIPTION_CHANGE_COLUMNS,
  assertNotEnding,
  assertPlanCanChange,
  cancelAtCycleEnd,
  changeRazorpayPlan,
  getLiveSubscription,
  razorpayPlanEnvKey,
  replaceScheduledChange,
  withdrawScheduledChange,
  type ChangeableSubscription,
} from '@/lib/billing/razorpay-subscription';
import type { Plan } from '@/lib/billing/types';

export const maxDuration = 60;

async function readSubscription(
  ctx: AccountContext
): Promise<ChangeableSubscription | null> {
  const { data, error } = await ctx.supabase
    .from('subscriptions')
    .select(SUBSCRIPTION_CHANGE_COLUMNS)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) throw new Error(`[billing/downgrade] ${error.message}`);
  return data as ChangeableSubscription | null;
}

// POST /api/billing/downgrade
// Schedules a plan reduction for the end of the current billing cycle, in
// Razorpay first: what it charges next is what the account gets.
// The user keeps current features until period_end.
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('owner');

    const body = await request.json().catch(() => null);
    const newPlan = body?.plan as Plan | undefined;
    if (!newPlan || !PLAN_ORDER.includes(newPlan)) {
      return NextResponse.json(
        { error: 'A valid plan is required' },
        { status: 400 }
      );
    }
    return await withPlanChangeClaim(
      supabaseAdmin(),
      ctx.accountId,
      newPlan,
      () => scheduleDowngrade(ctx, newPlan)
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

async function scheduleDowngrade(
  ctx: AccountContext,
  newPlan: Plan
): Promise<NextResponse> {
  const limits = await getPlanLimits(ctx);
  if (!isDowngrade(limits.plan, newPlan)) {
    return NextResponse.json(
      { error: `${newPlan} is not a downgrade from ${limits.plan}` },
      { status: 400 }
    );
  }

  const sub = await readSubscription(ctx);
  if (!sub) {
    return NextResponse.json(
      { error: 'No subscription found' },
      { status: 404 }
    );
  }
  assertNotEnding(sub);

  const admin = supabaseAdmin();
  const live = await getLiveSubscription(sub);
  if (live) {
    const planKey = razorpayPlanEnvKey(newPlan, sub.billing_cycle ?? 'monthly');
    const razorpayPlanId = process.env[planKey];
    if (newPlan !== 'starter' && !razorpayPlanId) {
      console.error(`[billing/downgrade] ${planKey} is not set`);
      return NextResponse.json(
        {
          error: `Billing is not configured for this plan yet (${planKey} is not set).`,
        },
        { status: 503 }
      );
    }
    if (newPlan !== 'starter') assertPlanCanChange(live);

    await replaceScheduledChange(admin, ctx.accountId, sub, live, () =>
      razorpayPlanId && newPlan !== 'starter'
        ? changeRazorpayPlan(live.id, razorpayPlanId, 'cycle_end')
        : cancelAtCycleEnd(live.id)
    );
  }

  const effectiveAt = live?.currentEnd
    ? new Date(live.currentEnd * 1000).toISOString()
    : (sub.current_period_end ?? new Date().toISOString());

  const { error: saveError } = await admin
    .from('subscriptions')
    .update({
      pending_plan: newPlan,
      pending_plan_effective_at: effectiveAt,
      canceled_at:
        live && newPlan === 'starter' ? new Date().toISOString() : null,
    })
    .eq('account_id', ctx.accountId);
  if (saveError) {
    console.error('[billing/downgrade] change not saved:', saveError);
    return NextResponse.json(
      {
        error: live
          ? 'Razorpay has your change and it will take effect at the end of this cycle, but we could not show it here.'
          : 'Your change could not be saved. Please try again.',
      },
      { status: 500 }
    );
  }

  const { error: auditError } = await admin.from('subscription_events').insert({
    account_id: ctx.accountId,
    event_type: 'downgrade_scheduled',
    from_plan: limits.plan,
    to_plan: newPlan,
    metadata: { effective_at: effectiveAt },
  });
  if (auditError) {
    console.error('[billing/downgrade] audit row not saved:', auditError);
  }

  return NextResponse.json({
    success: true,
    pendingPlan: newPlan,
    effectiveAt,
    message: `Your plan will switch to ${PLAN_CONFIG[newPlan].name} on ${new Date(effectiveAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
  });
}

// DELETE /api/billing/downgrade
// Withdraws a scheduled change, so the account stays on its current plan.
export async function DELETE() {
  try {
    const ctx = await requireRole('owner');
    return await withPlanChangeClaim(supabaseAdmin(), ctx.accountId, null, () =>
      withdrawDowngrade(ctx)
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

async function withdrawDowngrade(ctx: AccountContext): Promise<NextResponse> {
  const limits = await getPlanLimits(ctx);
  const sub = await readSubscription(ctx);
  if (!sub?.pending_plan) {
    return NextResponse.json(
      { error: 'No plan change is scheduled' },
      { status: 409 }
    );
  }
  if (
    sub.pending_plan_effective_at &&
    Date.parse(sub.pending_plan_effective_at) <= Date.now()
  ) {
    return NextResponse.json(
      { error: 'This change has already taken effect.' },
      { status: 409 }
    );
  }
  assertNotEnding(sub);

  const admin = supabaseAdmin();
  await withdrawScheduledChange(
    admin,
    ctx.accountId,
    await getLiveSubscription(sub)
  );

  const { error: auditError } = await admin.from('subscription_events').insert({
    account_id: ctx.accountId,
    event_type: 'downgrade_withdrawn',
    from_plan: limits.plan,
    to_plan: limits.plan,
    metadata: { withdrawn_plan: sub.pending_plan },
  });
  if (auditError) {
    console.error('[billing/downgrade] audit row not saved:', auditError);
  }

  return NextResponse.json({ success: true, plan: limits.plan });
}
