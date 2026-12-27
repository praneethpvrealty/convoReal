import type { SupabaseClient } from '@supabase/supabase-js';
import { UserFacingError } from '@/lib/auth/account';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import {
  SUBSCRIPTION_CHANGE_COLUMNS,
  cancelNow,
  readRazorpaySubscription,
  RazorpayRefusedError,
  RazorpayUnreachableError,
  replaceScheduledChange,
  type ChangeableSubscription,
} from './razorpay-subscription';
import { isRazorpaySubscriptionId } from './subscription-id';

const ENDED_STATUSES = ['cancelled', 'completed', 'expired'];

interface RazorpaySubscriptions {
  ids: string[];
  held: ChangeableSubscription | null;
  alreadyEndingId: string | null;
}

/** The plan's own subscription and every checkout the workspace opened: an
 *  upgrade through a new checkout replaces the first in our row, and an
 *  unpaid one can still be paid from its link. */
async function readSubscriptions(
  admin: SupabaseClient,
  accountId: string
): Promise<RazorpaySubscriptions> {
  const [plan, checkouts] = await Promise.all([
    admin
      .from('subscriptions')
      .select(SUBSCRIPTION_CHANGE_COLUMNS)
      .eq('account_id', accountId)
      .maybeSingle(),
    admin
      .from('subscription_events')
      .select('razorpay_event_id')
      .eq('account_id', accountId)
      .eq('event_type', 'subscription_created')
      .not('razorpay_event_id', 'is', null),
  ]);
  const error = plan.error ?? checkouts.error;
  if (error) {
    console.error('[billing] subscription lookup before deletion:', error);
    throw new UserFacingError(
      'We could not check whether this workspace has a subscription to cancel. Nothing was deleted. Please try again.',
      500
    );
  }

  const held = plan.data as ChangeableSubscription | null;
  const heldId = held?.razorpay_subscription_id ?? null;
  const ids = [
    heldId,
    ...(checkouts.data ?? []).map(
      (row) => row.razorpay_event_id as string | null
    ),
  ].filter(isRazorpaySubscriptionId);
  return {
    ids: [...new Set(ids)],
    held,
    alreadyEndingId: held?.canceled_at ? heldId : null,
  };
}

/** Cancels at once every Razorpay subscription that could still charge for
 *  this workspace. Call it before anything is deleted and let it throw: the
 *  ids needed to cancel go with the workspace's rows. */
export async function cancelSubscriptionsBeforeDeletion(
  admin: SupabaseClient,
  accountId: string
): Promise<void> {
  const { ids, held, alreadyEndingId } = await readSubscriptions(
    admin,
    accountId
  );
  if (ids.length === 0) return;
  if (!getRazorpayCredentials()) {
    console.error(
      `[billing] account ${accountId} not deleted: it has a Razorpay subscription, and RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not set`
    );
    throw new UserFacingError(
      'This workspace has a subscription, but billing is not set up on this server, so it could not be cancelled. Nothing was deleted. Please contact us.',
      503
    );
  }

  try {
    const found = await Promise.all(
      ids.map((id) => readRazorpaySubscription(id))
    );
    await Promise.all(
      found
        .filter(({ status }) => !ENDED_STATUSES.includes(status))
        .map(async (live) => {
          const { id, status } = live;
          const chargesNobody = status === 'created' || id === alreadyEndingId;
          try {
            await cancelNow(id).catch((err: unknown) => {
              const planChangeInTheWay =
                err instanceof RazorpayRefusedError &&
                live.hasScheduledChanges &&
                held?.razorpay_subscription_id === id;
              if (!planChangeInTheWay) throw err;
              return replaceScheduledChange(admin, accountId, held, live, () =>
                cancelNow(id)
              );
            });
            console.log(
              `[billing] ${logText(id)} cancelled, account ${accountId} is being deleted`
            );
          } catch (err) {
            if (!chargesNobody || !(err instanceof RazorpayRefusedError))
              throw err;
          }
        })
    );
  } catch (err) {
    if (err instanceof RazorpayUnreachableError) {
      throw new UserFacingError(
        'This workspace has a subscription, and Razorpay could not be reached to cancel it. Nothing was deleted. Please try again in a few minutes.',
        502
      );
    }
    console.error(
      `[billing] account ${accountId} not deleted, its subscription could not be cancelled:`,
      err
    );
    throw new UserFacingError(
      'This workspace has a subscription that Razorpay did not cancel. Nothing was deleted. Please try again, or contact us if it keeps happening.',
      502
    );
  }
}
