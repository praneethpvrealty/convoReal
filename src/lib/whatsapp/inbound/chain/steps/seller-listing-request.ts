import { processExternalListingMessage } from '@/lib/ai/chatbot-engine';
import {
  deletePropertyDraftSession,
  findPropertyDraftSession,
  insertPropertyDraftSession,
  propertyDraftDisposition,
} from '@/lib/ai/draft-sessions';
import {
  carriesPropertyDetails,
  newSellerDraft,
  offersAnotherProperty,
  offersPropertyToSell,
  advertisesProperty,
  sellerIntakeIntro,
} from '@/lib/ai/seller-intake';
import { checkAccountPropertyLimit } from '@/lib/billing/gates';
import {
  endFlowRunsForSellerIntake,
  findSellerIntakeIntro,
  hasActiveFlowRun,
  isAtSellerMenu,
} from '@/lib/flows/seller-intake-entry';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { hasRecentAgentReply } from '@/lib/whatsapp/agent-takeover';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import type { InboundChainContext, StepResult } from '../context';

async function startSellerIntake(
  ctx: InboundChainContext,
  introText: string | null
): Promise<boolean> {
  const {
    accountId,
    accessToken,
    message,
    phoneNumberId,
    senderPhone,
    contentText,
    contactRecord,
    conversation,
    isTextMessage,
  } = ctx;
  const db = supabaseAdmin();
  const send = (text: string) =>
    sendWhatsAppMessageAndPersist({
      accountId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      toPhone: senderPhone,
      kind: 'text',
      senderType: 'bot',
      text,
    });

  const { limitReached } = await checkAccountPropertyLimit(db, accountId);
  if (limitReached) {
    await endFlowRunsForSellerIntake(db, accountId, contactRecord.id);
    await send(
      "Thank you for offering us your property. We can't take new listings over WhatsApp right now, so our team will get in touch with you here."
    );
    return true;
  }

  const detailsGiven = isTextMessage && carriesPropertyDetails(contentText);
  const draft = newSellerDraft(contactRecord, detailsGiven);
  const { data, error } = await insertPropertyDraftSession(db, {
    account_id: accountId,
    contact_id: contactRecord.id,
    draft_data: draft,
    status: 'collecting',
    session_mode: 'external',
  });
  const session = data?.[0];
  if (error || !session) {
    console.error('[seller-listing-request] session insert failed:', error);
    return false;
  }

  try {
    await send(sellerIntakeIntro(introText, draft));
  } catch (err) {
    await deletePropertyDraftSession(db, session.id);
    throw err;
  }
  await endFlowRunsForSellerIntake(db, accountId, contactRecord.id);

  if (detailsGiven) {
    await processExternalListingMessage(
      message,
      contentText,
      contactRecord,
      conversation,
      accountId,
      accessToken,
      phoneNumberId
    );
  }
  return true;
}

export async function sellerListingRequest(
  ctx: InboundChainContext
): Promise<StepResult> {
  const {
    accountId,
    message,
    contentText,
    ownerCheck,
    contactRecord,
    conversation,
    enquiryIsDeliberate,
    isControlReply,
    isPropertyOwnerSender,
    isTextMessage,
  } = ctx;
  const tapped = message.type === 'interactive';
  if (
    ownerCheck.isOwner ||
    isControlReply ||
    enquiryIsDeliberate ||
    !(isTextMessage || tapped)
  ) {
    return 'continue';
  }
  const offers = isPropertyOwnerSender
    ? offersAnotherProperty(contentText)
    : offersPropertyToSell(contentText);
  const advertises =
    !offers &&
    isTextMessage &&
    !isPropertyOwnerSender &&
    advertisesProperty(contentText);
  if (!offers && !advertises) return 'continue';

  const db = supabaseAdmin();
  const intro = await findSellerIntakeIntro(db, accountId, contactRecord.id);
  if (!intro.available) return 'continue';
  if (
    advertises &&
    !(await isAtSellerMenu(db, accountId, contactRecord.id, intro))
  ) {
    return 'continue';
  }
  if (tapped && (await hasActiveFlowRun(db, accountId, contactRecord.id))) {
    return 'continue';
  }

  const { data: session } = await findPropertyDraftSession(
    db,
    contactRecord.id
  );
  if (
    session &&
    propertyDraftDisposition(session, Date.now(), false) === 'use'
  ) {
    return 'continue';
  }
  if (await hasRecentAgentReply(db, conversation.id)) return 'continue';
  if (session) await deletePropertyDraftSession(db, session.id);

  if (await startSellerIntake(ctx, intro.text)) return 'handled';
  return 'continue';
}
