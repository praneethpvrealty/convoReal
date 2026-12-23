import { receivesUpdateDigest } from '@/lib/owners/owner-digest';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { flagBroadcastReplyIfAny } from '@/lib/whatsapp/inbound/broadcast-reply';
import {
  clearStopHold,
  handleStopRequest,
  readStopIntent,
} from '@/lib/whatsapp/stop-request';
import type { InboundChainContext, StepResult } from '../context';

export async function stopRequest(
  ctx: InboundChainContext
): Promise<StepResult> {
  const { accountId, contactRecord, message } = ctx;
  const db = supabaseAdmin();
  const pending = Boolean(contactRecord.stop_asked_at);
  const intent = readStopIntent({
    text: message.button?.text ?? ctx.contentText,
    replyId: ctx.interactiveReplyId,
    pending,
  });
  // A listing owner's typed STOP is about their digest, which
  // ownerDigestCommand answers.
  const ownersStop =
    intent !== null &&
    intent.kind !== 'property' &&
    !ctx.interactiveReplyId &&
    (await receivesUpdateDigest(db, accountId, contactRecord.id));
  if (intent && !ownersStop && !ctx.ownerCheck.isOwner) {
    await flagBroadcastReplyIfAny(accountId, contactRecord.id);
    await handleStopRequest({
      db,
      accountId,
      userId: ctx.configOwnerUserId,
      agentUserId: contactRecord.assigned_agent_id ?? ctx.assignedAgentUserId,
      contact: contactRecord,
      conversationId: ctx.conversation.id,
      contextMessageId: message.context?.id ?? null,
      intent,
    });
    if (pending) await clearStopHold(db, accountId, contactRecord.id);
    return 'handled';
  }
  if (intent && pending) await clearStopHold(db, accountId, contactRecord.id);
  return 'continue';
}
