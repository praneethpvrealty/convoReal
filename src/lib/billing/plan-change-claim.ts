import type { SupabaseClient } from '@supabase/supabase-js';
import { subMinutes } from 'date-fns';
import { UserFacingError } from '@/lib/auth/account';
import { RazorpayUnconfirmedError } from './razorpay-subscription';
import type { Plan } from './types';

/** Longer than a request can run, so a claim that expired has no owner. */
const CLAIM_MINUTES = 5;

export class PlanChangeInProgressError extends UserFacingError {
  constructor() {
    super(
      'Another plan change is in progress or still being confirmed with Razorpay. Please wait about five minutes, then check your plan before trying again.',
      409
    );
    this.name = 'PlanChangeInProgressError';
  }
}

/** The unique razorpay_event_id lets one change per account in at a time. */
async function claimPlanChange(
  admin: SupabaseClient,
  accountId: string,
  toPlan: Plan | null
): Promise<string> {
  const key = `plan-change:${accountId}`;
  const { error: expiryError } = await admin
    .from('subscription_events')
    .update({ razorpay_event_id: null })
    .eq('razorpay_event_id', key)
    .lt('created_at', subMinutes(new Date(), CLAIM_MINUTES).toISOString());
  const { data, error } = await admin
    .from('subscription_events')
    .insert({
      account_id: accountId,
      event_type: 'plan_change_unconfirmed',
      to_plan: toPlan,
      razorpay_event_id: key,
    })
    .select('id')
    .single();
  if (error?.code === '23505') throw new PlanChangeInProgressError();
  if (error || !data) {
    console.error('[billing] plan change not started:', error ?? expiryError);
    throw new UserFacingError(
      'Your plan change could not be started, so nothing was changed. Please try again.',
      500
    );
  }
  return data.id as string;
}

/** Runs one plan change at a time for an account. A change Razorpay did not
 *  answer may still be made, so its claim stays until it expires. */
export async function withPlanChangeClaim<T>(
  admin: SupabaseClient,
  accountId: string,
  toPlan: Plan | null,
  change: () => Promise<T>
): Promise<T> {
  const claimId = await claimPlanChange(admin, accountId, toPlan);
  let unconfirmed = false;
  try {
    return await change();
  } catch (err) {
    unconfirmed = err instanceof RazorpayUnconfirmedError;
    throw err;
  } finally {
    if (!unconfirmed) {
      const { error } = await admin
        .from('subscription_events')
        .delete()
        .eq('id', claimId);
      if (error) console.error('[billing] plan change claim kept:', error);
    }
  }
}
