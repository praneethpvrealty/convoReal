import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountContext } from '@/lib/auth/account';
import { checkPlanLimit, gateResponse } from '@/lib/billing/gates';

export const OVERLAPPING_SEND_REASON =
  "Another broadcast started at the same moment, and together they pass this month's limit. Nothing was sent. Please try again.";

/** Closes a broadcast nobody was messaged from, so its saved recipients
 *  neither go out later nor count towards the month. */
export async function failUnsentBroadcast(
  admin: SupabaseClient,
  accountId: string,
  broadcastId: string,
  people: number,
  reason: string
): Promise<void> {
  const { error: recipientsError } = await admin
    .from('broadcast_recipients')
    .update({ status: 'failed', error_message: reason })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending');
  const { error: broadcastError } = await admin
    .from('broadcasts')
    .update({ status: 'failed', failed_count: people })
    .eq('id', broadcastId)
    .eq('account_id', accountId);
  const error = recipientsError ?? broadcastError;
  if (error) {
    throw new Error(
      `Failed to close broadcast ${broadcastId}: ${error.message}`
    );
  }
}

/**
 * Counts the month again once a broadcast's recipients are saved. Two sends
 * started at the same moment both pass the check before the save; the last to
 * finish saving always sees them both here, before anyone is messaged. If both
 * are saved by then, both are withdrawn: letting the earlier one through would
 * need it to be sure the later one has already counted.
 */
export async function withdrawIfOverPlanLimit(
  ctx: AccountContext,
  admin: SupabaseClient,
  broadcastId: string,
  people: number
): Promise<Response | null> {
  const gate = await checkPlanLimit(ctx, 'broadcasts', 0);
  if (gate.allowed) return null;
  await failUnsentBroadcast(
    admin,
    ctx.accountId,
    broadcastId,
    people,
    OVERLAPPING_SEND_REASON
  );
  return gateResponse({ ...gate, reason: OVERLAPPING_SEND_REASON });
}
