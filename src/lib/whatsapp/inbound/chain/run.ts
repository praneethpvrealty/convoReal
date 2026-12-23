import { isBuyerRequirementMessage } from '@/lib/ai/lead-routing';
import { detailsRequestForSharedListing } from '@/lib/ai/named-share';
import { isEngineControlReplyId } from '@/lib/whatsapp/control-reply-ids';
import {
  BOT_PAUSED_BLOCKED_MESSAGE,
  isBotPaused,
} from '@/lib/conversations/bot-pause';
import { CHAIN_ONLY_BLOCKED_MESSAGE } from '@/lib/contacts/chain-only';
import { DEAD_CONTACT_BLOCKED_MESSAGE } from '@/lib/contacts/lifecycle';
import {
  DO_NOT_CONTACT_BLOCKED_MESSAGE,
  isDoNotContact,
} from '@/lib/contacts/do-not-contact';
import { STOP_HOLD_BLOCKED_MESSAGE } from '@/lib/contacts/stop-hold';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isEarliestCustomerMessage } from '@/lib/whatsapp/serialized-inbound';
import type { InboundChainContext, InboundChainPayload } from './context';
import { INBOUND_STEPS, STEPS_WHILE_BOT_PAUSED } from './steps';

async function reloadRow<T extends { id: string }>(
  table: 'contacts' | 'conversations',
  accountId: string,
  row: T
): Promise<T> {
  const { data, error } = await supabaseAdmin()
    .from(table)
    .select('*')
    .eq('id', row.id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) {
    console.error(`[webhook] reloading ${table} ${row.id} failed:`, error);
  }
  return data ? { ...row, ...(data as Partial<T>) } : row;
}

async function buildInboundChainContext(
  payload: InboundChainPayload,
  { waited }: { waited: boolean },
  accountId: string,
  accessToken: string
): Promise<InboundChainContext> {
  const {
    message,
    configOwnerUserId,
    phoneNumberId,
    senderPhone,
    contactWasCreated,
    contentText,
    interactiveReplyId,
    nfmResponseJson,
    routingUpdate,
    enquiryPropertyId,
    enquiryIsDeliberate,
    enquiryPropertyTitle,
    enquiryPropertyStatus = null,
    enquiryPropertyListingType = null,
    specificPropertyInterest,
    propertyReferenceNeedsAgent,
    ownerCheck,
  } = payload;
  const contactRecord = waited
    ? await reloadRow('contacts', accountId, payload.contactRecord)
    : payload.contactRecord;
  const conversation = waited
    ? await reloadRow('conversations', accountId, payload.conversation)
    : payload.conversation;
  const isFirstInboundMessage =
    payload.isFirstInboundMessage &&
    (await isEarliestCustomerMessage(conversation.id, message.id));
  const isControlReply = Boolean(
    interactiveReplyId && isEngineControlReplyId(interactiveReplyId)
  );
  // The agent this lead is routed to (freshly resolved above, or a prior
  // assignment), falling back to the account owner. Used to target
  // booking + new-lead notifications at the right person.
  const assignedAgentUserId =
    routingUpdate.assigned_agent_id ||
    (conversation as { assigned_agent_id?: string | null }).assigned_agent_id ||
    configOwnerUserId;

  // An inbound reply makes an unset buyer HOT. Portal imports, property
  // matching and outbound messages never reach this branch.
  const isTextMessage = message.type === 'text';
  const buyerRequirementMessage =
    !ownerCheck.isOwner &&
    isTextMessage &&
    isBuyerRequirementMessage(contentText) &&
    !(await detailsRequestForSharedListing(
      supabaseAdmin(),
      accountId,
      contactRecord.id,
      conversation.id,
      contentText,
      { messageId: message.id, quotedMessageId: message.context?.id ?? null }
    ));

  return {
    accountId,
    accessToken,
    message,
    configOwnerUserId,
    phoneNumberId,
    senderPhone,
    contactWasCreated,
    contentText,
    interactiveReplyId,
    nfmResponseJson,
    routingUpdate,
    enquiryPropertyId,
    enquiryIsDeliberate,
    enquiryPropertyTitle,
    enquiryPropertyStatus,
    enquiryPropertyListingType,
    specificPropertyInterest,
    propertyReferenceNeedsAgent,
    ownerCheck,
    contactRecord,
    conversation,
    waited,
    isFirstInboundMessage,
    isControlReply,
    assignedAgentUserId,
    isTextMessage,
    buyerRequirementMessage,
    ownedListings: [],
    isPropertyOwnerSender: false,
    agentHandling: false,
    inboundText: '',
    tappedHumanRequest: null,
    flowConsumed: false,
  };
}

export async function handleInboundChain(
  payload: InboundChainPayload,
  options: { waited: boolean },
  accountId: string,
  accessToken: string
) {
  const ctx = await buildInboundChainContext(
    payload,
    options,
    accountId,
    accessToken
  );
  // Several steps answer with a direct Meta call rather than through the
  // dispatcher, so its refusal alone would not keep them quiet. The
  // message is already stored for the inbox; nothing replies to it.
  if (isDoNotContact(ctx.contactRecord)) {
    console.info(
      `[webhook] ${ctx.message.id} from a do-not-contact contact — no automated reply`
    );
    return;
  }
  const paused = await isBotPaused(
    supabaseAdmin(),
    accountId,
    ctx.conversation.id
  );
  if (paused && payload.replay) return;
  ctx.botPaused = paused;
  const steps = paused
    ? INBOUND_STEPS.filter((step) => STEPS_WHILE_BOT_PAUSED.has(step.name))
    : payload.replay
      ? INBOUND_STEPS.filter((step) => !STEPS_WHILE_BOT_PAUSED.has(step.name))
      : INBOUND_STEPS;
  for (const step of steps) {
    let result: Awaited<ReturnType<typeof step.run>>;
    try {
      result = await step.run(ctx);
    } catch (err) {
      if (!isSendPolicyRefusal(err)) throw err;
      // The step claimed the message and the dispatcher refused its
      // reply on policy: the contact is dead or chain-only, or the bot
      // was switched off under it. Every later step's send would be
      // refused the same way, and the queue's retries and dead-letter
      // queue cannot change a policy, so the chain ends here quietly
      // instead of failing the webhook.
      console.warn(
        `[webhook] ${step.name} stood down on ${ctx.message.id}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return;
    }
    if (result === 'handled') return;
  }
}

const SEND_POLICY_REFUSALS = [
  DEAD_CONTACT_BLOCKED_MESSAGE,
  DO_NOT_CONTACT_BLOCKED_MESSAGE,
  STOP_HOLD_BLOCKED_MESSAGE,
  BOT_PAUSED_BLOCKED_MESSAGE,
  CHAIN_ONLY_BLOCKED_MESSAGE,
];

export function isSendPolicyRefusal(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return SEND_POLICY_REFUSALS.some((refusal) => text.includes(refusal));
}
