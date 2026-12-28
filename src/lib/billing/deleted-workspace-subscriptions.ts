import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, addMinutes } from 'date-fns';
import { UserFacingError } from '@/lib/auth/account';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';
import {
  cancelNow,
  cancelScheduledChange,
  readRazorpaySubscription,
  RazorpayRefusedError,
  RazorpayUnreachableError,
} from './razorpay-subscription';

const ENDED_STATUSES = ['cancelled', 'completed', 'expired'];
const BATCH_SIZE = 20;
const FIRST_RETRY_MINUTES = 10;
const LONGEST_RETRY_MINUTES = 24 * 60;
/** About two and a half hours after the deletion. */
const STUCK_ATTEMPTS = 5;

interface QueuedCancellation {
  id: string;
  account_id: string;
  razorpay_subscription_id: string;
  ends_at: string | null;
  attempts: number;
}

/** Stops a deletion whose subscriptions could not be cancelled afterwards:
 *  Razorpay is down, does not know one, or is not set up here. It only reads,
 *  so a deletion that fails later leaves the subscription as it was. */
export async function assertSubscriptionsCanBeCancelled(
  admin: SupabaseClient,
  accountId: string
): Promise<void> {
  const { data, error } = await admin.rpc('workspace_razorpay_subscriptions', {
    p_account_id: accountId,
  });
  if (error) {
    console.error('[billing] subscription lookup before deletion:', error);
    throw new UserFacingError(
      'We could not check whether this workspace has a subscription to cancel. Nothing was deleted. Please try again.',
      500
    );
  }
  const ids = ((data ?? []) as { razorpay_subscription_id: string }[]).map(
    (row) => row.razorpay_subscription_id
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
    await Promise.all(ids.map((id) => readRazorpaySubscription(id)));
  } catch (err) {
    if (err instanceof RazorpayUnreachableError) {
      throw new UserFacingError(
        'This workspace has a subscription, and Razorpay could not be reached to cancel it. Nothing was deleted. Please try again in a few minutes.',
        502
      );
    }
    console.error(
      `[billing] account ${accountId} not deleted, Razorpay did not return its subscription:`,
      err
    );
    throw new UserFacingError(
      'This workspace has a subscription that Razorpay did not recognise, so it could not be cancelled. Nothing was deleted. Please try again, or contact us if it keeps happening.',
      502
    );
  }
}

/** False when Razorpay refused, which can also mean it has already ended. */
async function tryCancelNow(id: string): Promise<boolean> {
  try {
    await cancelNow(id);
    return true;
  } catch (err) {
    if (err instanceof RazorpayRefusedError) return false;
    throw err;
  }
}

/** Cancels a subscription at once and returns the status it is left in. Safe
 *  to repeat: the status is read first, so a cancel whose answer never arrived
 *  is found done. Taken or refused, only Razorpay's own status says it ended.
 *  Razorpay can refuse because a plan change is scheduled, so that is
 *  withdrawn and the cancel sent again even if the withdrawal is in doubt. */
async function endSubscription(id: string): Promise<string> {
  const live = await readRazorpaySubscription(id);
  if (ENDED_STATUSES.includes(live.status)) return live.status;
  if (!(await tryCancelNow(id)) && live.hasScheduledChanges !== false) {
    await cancelScheduledChange(live).catch((err: unknown) => {
      console.error(
        `[billing] ${logText(id)}: its scheduled plan change was not confirmed withdrawn:`,
        err
      );
    });
    await tryCancelNow(id);
  }
  return (await readRazorpaySubscription(id)).status;
}

/** Moves the next attempt on before calling Razorpay, so a run at the same
 *  moment skips the row and a run that dies here is picked up again. */
async function claim(
  admin: SupabaseClient,
  row: QueuedCancellation
): Promise<boolean> {
  const retryMinutes = Math.min(
    FIRST_RETRY_MINUTES * 2 ** row.attempts,
    LONGEST_RETRY_MINUTES
  );
  const { data, error } = await admin
    .from('subscription_cancellations')
    .update({
      attempts: row.attempts + 1,
      next_attempt_at: addMinutes(new Date(), retryMinutes).toISOString(),
    })
    .eq('id', row.id)
    .eq('attempts', row.attempts)
    .select('id')
    .maybeSingle();
  if (error) throw new Error(`could not claim it: ${error.message}`);
  return data !== null;
}

async function processCancellation(
  admin: SupabaseClient,
  row: QueuedCancellation
): Promise<'ended' | 'pending' | 'taken' | 'unrecorded'> {
  const label = `${logText(row.razorpay_subscription_id)} of account ${row.account_id}`;
  try {
    if (!(await claim(admin, row))) return 'taken';
  } catch (err) {
    console.error(`[billing] ${label} was not tried:`, err);
    return 'unrecorded';
  }

  let status = 'unknown';
  let failure: string | null = null;
  try {
    status = await endSubscription(row.razorpay_subscription_id);
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
  }

  if (!ENDED_STATUSES.includes(status)) {
    const attempts = row.attempts + 1;
    const reason = failure ?? `Razorpay still reports it as ${logText(status)}`;
    const quiet =
      status === 'created' ||
      (row.ends_at !== null && new Date() < addDays(new Date(row.ends_at), 1));
    if (quiet) {
      console.warn(`[billing] ${label} is followed until it ends: ${reason}`);
    } else {
      console.error(
        `[billing] ${label} is not cancelled after ${attempts} attempt(s) and can still charge. It is retried; if this keeps happening, cancel it in Razorpay's dashboard: ${reason}`
      );
    }
    const { error } = await admin
      .from('subscription_cancellations')
      .update({
        last_error: reason,
        stuck: !quiet && attempts >= STUCK_ATTEMPTS,
      })
      .eq('id', row.id);
    if (!error) return 'pending';
    console.error(`[billing] ${label}: the failure was not saved:`, error);
    return 'unrecorded';
  }

  const { error } = await admin
    .from('subscription_cancellations')
    .delete()
    .eq('id', row.id);
  if (error) {
    console.error(`[billing] ${label} has ended but stays queued:`, error);
    return 'pending';
  }
  console.log(`[billing] ${label} has ended: ${logText(status)}`);
  return 'ended';
}

/** Cancels the subscriptions left behind by a deleted workspace, or by a plan
 *  bought again after its payments failed: one workspace's right after its
 *  deletion, or every one that is due. A row stays queued, and is tried at
 *  least once a day, until Razorpay reports it ended. `stuck` is every row in
 *  the queue that needs a person, tried in this run or not. */
export async function cancelQueuedSubscriptions(
  admin: SupabaseClient,
  accountId?: string
): Promise<{ ended: number; pending: number; stuck: number }> {
  const queue = admin
    .from('subscription_cancellations')
    .select('id, account_id, razorpay_subscription_id, ends_at, attempts');
  // Not by time right after a deletion: the row carries the database's clock,
  // which can be ahead of this one.
  const { data, error } = await (
    accountId
      ? queue.eq('account_id', accountId).eq('attempts', 0)
      : queue.lte('next_attempt_at', new Date().toISOString())
  )
    .order('next_attempt_at', { ascending: true })
    .limit(BATCH_SIZE);
  if (error) throw new Error(`[cancelQueuedSubscriptions] ${error.message}`);

  const results = await Promise.all(
    ((data ?? []) as QueuedCancellation[]).map((row) =>
      processCancellation(admin, row)
    )
  );
  if (results.includes('unrecorded')) {
    throw new Error('[cancelQueuedSubscriptions] the queue was not updated');
  }

  const { data: stuck, error: stuckError } = await admin
    .from('subscription_cancellations')
    .select('id')
    .eq('stuck', true);
  if (stuckError) {
    throw new Error(`[cancelQueuedSubscriptions] ${stuckError.message}`);
  }
  return {
    ended: results.filter((result) => result === 'ended').length,
    pending: results.filter((result) => result === 'pending').length,
    stuck: stuck?.length ?? 0,
  };
}
