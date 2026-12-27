import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountContext } from '@/lib/auth/account';
import { checkPlanLimit, gateResponse } from '@/lib/billing/gates';

/**
 * Recounts once a broadcast's recipients are saved. Two sends started at the
 * same moment both pass the check before the save; whichever counts last sees
 * them both and is withdrawn here, before anyone is messaged.
 */
export async function withdrawIfOverPlanLimit(
  ctx: AccountContext,
  admin: SupabaseClient,
  broadcastId: string
): Promise<Response | null> {
  const gate = await checkPlanLimit(ctx, 'broadcasts', 0);
  if (gate.allowed) return null;

  const { error: broadcastError } = await admin
    .from('broadcasts')
    .update({ status: 'failed' })
    .eq('id', broadcastId)
    .eq('account_id', ctx.accountId);
  if (broadcastError) throw new Error(broadcastError.message);

  const { error: recipientsError } = await admin
    .from('broadcast_recipients')
    .update({ status: 'failed', error_message: gate.reason ?? null })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending');
  if (recipientsError) throw new Error(recipientsError.message);

  return gateResponse(gate);
}
