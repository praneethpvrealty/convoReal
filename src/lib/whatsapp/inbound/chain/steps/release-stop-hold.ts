import { supabaseAdmin } from '@/lib/supabase/admin';
import { clearStopHold, readStopIntent } from '@/lib/whatsapp/stop-request';
import type { InboundChainContext, StepResult } from '../context';

// Whatever the buyer writes next ends the hold their STOP started. An
// answer to the STOP question keeps it until stopRequest has saved it.
export async function releaseStopHold(
  ctx: InboundChainContext
): Promise<StepResult> {
  const { accountId, contactRecord, message } = ctx;
  if (!contactRecord.stop_asked_at) return 'continue';
  const answer = readStopIntent({
    text: message.button?.text ?? ctx.contentText,
    replyId: ctx.interactiveReplyId,
    pending: true,
  });
  if (!answer)
    await clearStopHold(supabaseAdmin(), accountId, contactRecord.id);
  return 'continue';
}
