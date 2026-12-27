import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getPlanLimits } from '@/lib/billing/gates';
import {
  SUBSCRIPTION_CHANGE_COLUMNS,
  assertNotEnding,
  cancelAtCycleEnd,
  getLiveSubscription,
  type ChangeableSubscription,
} from '@/lib/billing/razorpay-subscription';

// POST /api/billing/cancel
// Cancels the subscription at end of current billing cycle.
// Account reverts to Starter when the period ends.
export async function POST() {
  try {
    const ctx = await requireRole('owner');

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

    assertNotEnding(sub as ChangeableSubscription);
    const live = await getLiveSubscription(sub as ChangeableSubscription);
    if (live) await cancelAtCycleEnd(live.id);

    const admin = supabaseAdmin();
    await admin
      .from('subscriptions')
      .update({ status: 'canceled', canceled_at: new Date().toISOString() })
      .eq('account_id', ctx.accountId);

    await admin.from('subscription_events').insert({
      account_id: ctx.accountId,
      event_type: 'canceled',
      from_plan: limits.plan,
      to_plan: 'starter',
      metadata: { effective_at: sub.current_period_end },
    });

    return NextResponse.json({
      success: true,
      message: `Subscription canceled. You retain access until ${new Date(sub.current_period_end ?? Date.now()).toLocaleDateString('en-IN')}.`,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
