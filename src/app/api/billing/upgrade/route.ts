import { NextRequest, NextResponse } from 'next/server';
import {
  requireRole,
  toErrorResponse,
  type AccountContext,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { billingDetailsRequired } from '@/lib/billing/billing-details-gate';
import { getPlanLimits } from '@/lib/billing/gates';
import { withPlanChangeClaim } from '@/lib/billing/plan-change-claim';
import { isUpgrade } from '@/lib/billing/plan-config';
import {
  SUBSCRIPTION_CHANGE_COLUMNS,
  assertNotEnding,
  assertPlanCanChange,
  changeRazorpayPlan,
  getLiveSubscription,
  replaceScheduledChange,
  type ChangeableSubscription,
} from '@/lib/billing/razorpay-subscription';
import type { Plan } from '@/lib/billing/types';
import { grantSubscriptionCredits } from '@/lib/credits/grant';
import { processReferralConversion } from '@/lib/credits/referral';
import type {
  SubscriptionPlanForCredits,
  BillingCycleForCredits,
} from '@/lib/credits/types';

export const maxDuration = 60;

function isPaidPlan(plan: string): plan is SubscriptionPlanForCredits {
  return plan === 'solo_pro' || plan === 'team' || plan === 'agency';
}

// POST /api/billing/upgrade
// Switches an active Razorpay subscription to a higher plan immediately.
// Razorpay prorates the charge for the remaining days in the current cycle.
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('owner');

    const body = await request.json().catch(() => null);
    const newPlan = body?.plan as Plan | undefined;
    if (!newPlan) {
      return NextResponse.json({ error: 'plan is required' }, { status: 400 });
    }
    return await withPlanChangeClaim(
      supabaseAdmin(),
      ctx.accountId,
      newPlan,
      () => upgradePlan(ctx, newPlan)
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

async function upgradePlan(
  ctx: AccountContext,
  newPlan: Plan
): Promise<NextResponse> {
  const limits = await getPlanLimits(ctx);
  if (!isUpgrade(limits.plan, newPlan)) {
    return NextResponse.json(
      { error: `${newPlan} is not an upgrade from ${limits.plan}` },
      { status: 400 }
    );
  }

  const { data } = await ctx.supabase
    .from('subscriptions')
    .select(SUBSCRIPTION_CHANGE_COLUMNS)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  const sub = data as ChangeableSubscription | null;

  const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
  const razorpayKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const newPlanKey = `RAZORPAY_PLAN_${newPlan.toUpperCase()}_${limits.billing_cycle?.toUpperCase() ?? 'MONTHLY'}`;
  const newRazorpayPlanId = process.env[newPlanKey];
  const hasKeys = !!razorpayKeyId && !!razorpayKeySecret;

  // Sandbox/Development bypass: with NO Razorpay keys configured there's no
  // way to charge, so activate the upgrade directly in the DB (offline/local
  // testing, easy onboarding). When keys ARE present but this plan/cycle has
  // no Razorpay plan id, we deliberately do NOT bypass — see the guard below —
  // so a missing plan-id env var can't silently hand out a free upgrade in a
  // payment-enabled deployment.
  //
  // This runs BEFORE the razorpay_subscription_id guard below on purpose: an
  // account whose current plan was set without a live Razorpay subscription
  // (offline/comped/admin-override, or a prior sandbox create-subscription) has
  // no razorpay_subscription_id to PATCH, yet must still be able to upgrade.
  if (!hasKeys) {
    console.log(
      `[DEVELOPMENT BYPASS] Razorpay key/plan not configured. Auto-upgrading to ${newPlan} for account ${ctx.accountId}`
    );

    const admin = supabaseAdmin();
    const { error: saveError } = await admin
      .from('subscriptions')
      .update({
        plan: newPlan,
        razorpay_plan_id: newRazorpayPlanId || 'plan_mock_' + newPlan,
        pending_plan: null,
        pending_plan_effective_at: null,
      })
      .eq('account_id', ctx.accountId);
    if (saveError) {
      console.error('[billing/upgrade] upgrade not saved:', saveError);
      return NextResponse.json(
        { error: 'Your upgrade could not be saved. Please try again.' },
        { status: 500 }
      );
    }

    await admin.from('subscription_events').insert({
      account_id: ctx.accountId,
      event_type: 'upgraded',
      from_plan: limits.plan,
      to_plan: newPlan,
      metadata: { immediate: true, mock: true },
    });

    if (isPaidPlan(newPlan)) {
      const cycle = limits.billing_cycle || 'monthly';
      const creditsCycle: BillingCycleForCredits =
        cycle === 'quarterly'
          ? '3month'
          : cycle === 'monthly'
            ? 'monthly'
            : 'annual';
      await grantSubscriptionCredits(ctx.accountId, newPlan, creditsCycle, {
        isNewCycle: false,
        periodEnd: sub?.current_period_end ?? new Date().toISOString(),
      }).catch((err) =>
        console.error('[billing/upgrade] grantSubscriptionCredits failed:', err)
      );
      await processReferralConversion(ctx.accountId, newPlan).catch((err) =>
        console.error(
          '[billing/upgrade] processReferralConversion failed:',
          err
        )
      );
    }

    return NextResponse.json({ success: true, plan: newPlan });
  }

  // Keys are configured (payments enabled) but this plan/cycle has no Razorpay
  // plan id — refuse rather than silently granting a free upgrade. Set
  // RAZORPAY_PLAN_<PLAN>_<CYCLE> (named in the message) to enable it.
  if (!newRazorpayPlanId) {
    console.error(
      `[billing/upgrade] ${newPlanKey} is not set — refusing free upgrade for account ${ctx.accountId}`
    );
    return NextResponse.json(
      {
        error: `Billing is not configured for this plan yet (${newPlanKey} is not set).`,
      },
      { status: 503 }
    );
  }

  // Live Razorpay path — needs an existing subscription object to modify.
  if (sub) assertNotEnding(sub);
  const live = sub ? await getLiveSubscription(sub) : null;
  if (!sub || !live) {
    return NextResponse.json(
      {
        error:
          'No active subscription found. Use /api/billing/create-subscription to subscribe first.',
      },
      { status: 404 }
    );
  }

  assertPlanCanChange(live);
  const missingDetails = await billingDetailsRequired(ctx);
  if (missingDetails) return missingDetails;

  const admin = supabaseAdmin();
  await replaceScheduledChange(admin, ctx.accountId, sub, live, async () => {
    if (live.planId === newRazorpayPlanId) return;
    await changeRazorpayPlan(live.id, newRazorpayPlanId, 'now');
  });

  const { error: saveError } = await admin
    .from('subscriptions')
    .update({
      plan: newPlan,
      razorpay_plan_id: newRazorpayPlanId,
      pending_plan: null,
      pending_plan_effective_at: null,
    })
    .eq('account_id', ctx.accountId);
  if (saveError) {
    console.error('[billing/upgrade] upgrade not saved:', saveError);
    return NextResponse.json(
      {
        error:
          'Razorpay has your upgrade, but we could not save it here. Please choose the same plan again to finish it. We check with Razorpay first, so it is not sent twice.',
      },
      { status: 500 }
    );
  }

  const { error: auditError } = await admin.from('subscription_events').insert({
    account_id: ctx.accountId,
    event_type: 'upgraded',
    from_plan: limits.plan,
    to_plan: newPlan,
    metadata: { immediate: true },
  });
  if (auditError) {
    console.error('[billing/upgrade] audit row not saved:', auditError);
  }

  // Immediate upgrade — grant the new plan's monthly credits right
  // away (not a new committed term, so no commitment bonus here;
  // that's reserved for the webhook's subscription.activated/
  // charged path where a fresh cycle is actually being purchased).
  if (isPaidPlan(newPlan)) {
    await grantSubscriptionCredits(ctx.accountId, newPlan, 'monthly', {
      isNewCycle: false,
      periodEnd: sub.current_period_end ?? new Date().toISOString(),
    }).catch((err) =>
      console.error('[billing/upgrade] grantSubscriptionCredits failed:', err)
    );
    await processReferralConversion(ctx.accountId, newPlan).catch((err) =>
      console.error('[billing/upgrade] processReferralConversion failed:', err)
    );
  }

  return NextResponse.json({ success: true, plan: newPlan });
}
