import { supabaseAdmin } from '@/lib/supabase/admin';
import type { InboundChainContext, StepResult } from '../context';

// Whatever the buyer writes next ends the hold their STOP started. The
// loaded row keeps stop_asked_at, so stopRequest still knows this
// message may be the answer.
export async function releaseStopHold(
  ctx: InboundChainContext
): Promise<StepResult> {
  if (!ctx.contactRecord.stop_asked_at) return 'continue';
  const { data, error } = await supabaseAdmin()
    .from('contacts')
    .update({ stop_asked_at: null })
    .eq('id', ctx.contactRecord.id)
    .eq('account_id', ctx.accountId)
    .select('id');
  if (error || !data?.length) {
    console.error('[webhook] stop hold not released:', error?.message);
  }
  return 'continue';
}
