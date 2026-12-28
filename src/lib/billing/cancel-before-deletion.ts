import type { SupabaseClient } from '@supabase/supabase-js';
import { UserFacingError } from '@/lib/auth/account';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import {
  PlanChangeInProgressError,
  withPlanChangeClaim,
} from './plan-change-claim';
import {
  SUBSCRIPTION_CHANGE_COLUMNS,
  cancelNow,
  readRazorpaySubscription,
  RazorpayRefusedError,
  RazorpayUnconfirmedError,
  RazorpayUnreachableError,
  replaceScheduledChange,
  type ChangeableSubscription,
} from './razorpay-subscription';
import { isRazorpaySubscriptionId } from './subscription-id';

const ENDED_STATUSES = ['cancelled', 'completed', 'expired'];

/** The scheduled plan change made way for a cancellation that then failed. */
class ScheduledChangeLostError extends UserFacingError {
  constructor(cause: unknown) {
    const outcome =
      cause instanceof RazorpayUnconfirmedError
        ? 'may have been withdrawn. Please wait about five minutes, then check'
        : 'was withdrawn and could not be put back. Please check';
    super(
      `Razorpay did not confirm that this workspace's subscription was cancelled, so nothing was deleted. Its scheduled plan change ${outcome} the plan in Settings before trying again, or contact us to check what will be charged.`,
      502
    );
    this.name = 'ScheduledChangeLostError';
    this.cause = cause;
  }
}

/** Withdraws the change Razorpay will not cancel around, then cancels. The
 *  plan is read again once the account is claimed: a change that finished
 *  just before would otherwise be overwritten with the one it replaced. */
async function cancelInPlaceOfChange(
  admin: SupabaseClient,
  accountId: string,
  id: string
): Promise<void> {
  let withdrawing = false;
  try {
    await withPlanChangeClaim(admin, accountId, null, async () => {
      const { held } = await readSubscriptions(admin, accountId);
      if (held?.razorpay_subscription_id !== id) {
        throw new Error('The plan moved to another subscription meanwhile');
      }
      const live = await readRazorpaySubscription(id);
      withdrawing = true;
      await replaceScheduledChange(admin, accountId, held, live, () =>
        cancelNow(id)
      );
    });
  } catch (err) {
    const changeIsStillScheduled =
      !withdrawing ||
      err instanceof RazorpayRefusedError ||
      (err instanceof RazorpayUnreachableError &&
        !(err instanceof RazorpayUnconfirmedError));
    throw changeIsStillScheduled ? err : new ScheduledChangeLostError(err);
  }
}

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
    const results = await Promise.allSettled(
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
              return cancelInPlaceOfChange(admin, accountId, id);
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
    // The plan's own subscription comes first, so its failure is the one told.
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  } catch (err) {
    if (err instanceof RazorpayUnreachableError) {
      throw new UserFacingError(
        'This workspace has a subscription, and Razorpay could not be reached to cancel it. Nothing was deleted. Please try again in a few minutes.',
        502
      );
    }
    if (err instanceof PlanChangeInProgressError) {
      throw new UserFacingError(
        'A plan change for this workspace is in progress or still being confirmed with Razorpay, so nothing was deleted. Please try again in about five minutes.',
        409
      );
    }
    console.error(
      `[billing] account ${accountId} not deleted, its subscription could not be cancelled:`,
      err
    );
    if (err instanceof ScheduledChangeLostError) throw err;
    throw new UserFacingError(
      'This workspace has a subscription that Razorpay did not cancel. Nothing was deleted. Please try again, or contact us if it keeps happening.',
      502
    );
  }
}
