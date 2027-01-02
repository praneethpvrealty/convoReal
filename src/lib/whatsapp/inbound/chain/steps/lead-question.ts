import {
  answerLeadQuestion,
  asksExactLocation,
  isHandoverText,
  looksLikeQuestion,
  mergeLeadAnswers,
  previousLeadQuestion,
  questionSubjectProperties,
  requestsHumanContact,
  subjectPortalListings,
  type LeadAnswer,
} from '@/lib/ai/lead-question';
import { referencesSharedListing } from '@/lib/ai/described-listing';
import {
  markBotInstructionsFired,
  retrieveBotInstructions,
} from '@/lib/ai/bot-instructions';
import {
  isPhotoHandoverText,
  photoHandoverText,
  requestsPropertyPhotos,
  sendSubjectPhotos,
} from '@/lib/ai/photo-request';
import { parseOrdinalReferences } from '@/lib/ai/shortlist-reference';
import {
  asksDetailsOfDescribedListing,
  asksForInventory,
  asksListingAttribute,
  disputesSharedListing,
} from '@/lib/ai/requirement-signal';
import {
  isListingLive,
  unavailableListingReply,
} from '@/lib/inventory/listing-status';
import {
  hasRequirementOnFile,
  sendRequirementConfirmAfterRegret,
} from '@/lib/whatsapp/unavailable-brief-followup';
import { listingTitleForMessage } from '@/lib/inventory/listing-title';
import { checkListingBeforeSend } from '@/lib/moderation/listing-hold';
import { createNotification } from '@/lib/notifications/create';
import { fileChatLocationRequest } from '@/lib/inventory/location-requests';
import { relayLeadMessageToBridgedAgent } from '@/lib/whatsapp/reply-bridge';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import {
  messageSenderLabel,
  resolveMessageSender,
} from '@/lib/whatsapp/message-sender';
import { asksWhoWeAre } from '@/lib/owners/owner-reply';
import { withListingLink } from '@/lib/whatsapp/listing-link-reply';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { latestTeamReply } from '@/lib/whatsapp/agent-takeover';
import type { InboundChainContext, StepResult } from '../context';

export function withoutHandovers(
  answers: LeadAnswer[],
  subjects: { title?: string | null }[]
): LeadAnswer | null {
  const kept = answers.flatMap((answer, i) =>
    answer.source === 'handover' ? [] : [{ answer, subject: subjects[i] ?? {} }]
  );
  if (kept.length === 0) return null;
  if (kept.length === answers.length)
    return mergeLeadAnswers(answers, subjects);
  const merged = mergeLeadAnswers(
    kept.map((k) => k.answer),
    kept.map((k) => k.subject)
  );
  return {
    ...merged,
    text: kept
      .map(({ answer, subject }) => {
        const title = subject.title?.trim();
        return title ? `*${title}*\n${answer.text}` : answer.text;
      })
      .join('\n\n'),
  };
}

const IDENTITY_QUESTION_WORDS = 8;

export function asksOnlyWhoWeAre(text: string | null | undefined): boolean {
  const value = (text || '').trim();
  return (
    asksWhoWeAre(value) &&
    value.split(/\s+/).length <= IDENTITY_QUESTION_WORDS &&
    !requestsHumanContact(value)
  );
}

export function buildIdentityAnswer(
  senderLabel: string,
  subject?: { title?: string | null; property_code?: string | null } | null
): string {
  const title = listingTitleForMessage(subject?.title);
  const code = subject?.property_code?.trim();
  return title
    ? `Hello! This is ${senderLabel}. We are the brokerage handling the listing *${title}*${code ? ` (Property code: ${code})` : ''}. How can I help you with this property today?`
    : `Hello! This is ${senderLabel}. How can I help you with your property search today?`;
}

export async function handoverAlreadyPromised(
  db: Parameters<typeof latestTeamReply>[0],
  conversationId: string
): Promise<boolean> {
  const latest = await latestTeamReply(db, conversationId);
  return (
    latest?.senderType === 'bot' &&
    (isHandoverText(latest.text) || isPhotoHandoverText(latest.text))
  );
}

export async function leadQuestion(
  ctx: InboundChainContext
): Promise<StepResult> {
  const {
    accountId,
    message,
    configOwnerUserId,
    senderPhone,
    ownerCheck,
    contactRecord,
    conversation,
    assignedAgentUserId,
    buyerRequirementMessage,
    isPropertyOwnerSender,
    inboundText,
    tappedHumanRequest,
    flowConsumed,
    agentHandling,
  } = ctx;
  // A lead's question nothing above claimed. Answer it from the listing
  // they were last sent — free fields first, then Gemini grounded in
  // those same fields — and when neither can, say so and put a person
  // on it rather than guessing or going quiet.
  if (
    !flowConsumed &&
    (!buyerRequirementMessage || asksForInventory(inboundText)) &&
    !ownerCheck.isOwner &&
    !isPropertyOwnerSender &&
    (tappedHumanRequest !== null ||
      (message.type === 'text' &&
        (looksLikeQuestion(inboundText) ||
          asksForInventory(inboundText) ||
          asksOnlyWhoWeAre(inboundText) ||
          // "Location road width" names the field it wants and nothing
          // else: not question-shaped, but a question about the listing.
          asksListingAttribute(inboundText) ||
          // "I had asked for the exact location" is neither, but it asks
          // for the guarded address only the listing side can release.
          asksExactLocation(inboundText) ||
          asksDetailsOfDescribedListing(inboundText) ||
          // "It doesn't seem to be a 30-50 plot" disputes the listing's
          // record: not a question by shape, but about the listing, and
          // only a person can settle it.
          disputesSharedListing(inboundText) ||
          requestsHumanContact(inboundText) ||
          // "Sir can I get images" is not question-shaped either, but it
          // asks for the listing's own photos, which we hold.
          requestsPropertyPhotos(inboundText) ||
          // "Option 2" is not question-shaped, but the shortlist that
          // numbered it closed with "reply with the number", so it is an
          // answer to us and it is about one listing.
          parseOrdinalReferences(inboundText).length > 0 ||
          // "No this 40,000 sqft one" is a correction: it names the
          // listing, and the question it belongs to was asked just
          // before it.
          referencesSharedListing(inboundText))))
  ) {
    const leadText = tappedHumanRequest ?? inboundText;
    const admin = supabaseAdmin();
    // Plural: a buyer who asks about "options 1 & 2" asked two
    // questions, and answering only the first leaves the second
    // hanging on a listing they had already numbered for us.
    // The buyer's message and the one they swiped to quote travel with
    // the question: a quoted share names its listing outright.
    const subjects = await questionSubjectProperties(
      admin,
      accountId,
      contactRecord.id,
      conversation.id,
      leadText,
      { messageId: message.id, quotedMessageId: message.context?.id ?? null }
    );

    // A photo request is answered with the photos themselves, not with
    // prose about them. When they cannot be sent — no listing pinned to
    // the thread, or a gallery the confidential switch emptied — the
    // handover below promises them and summons the person who has them.
    // A lead asking to be called stays with the callback branch even
    // when photos are mentioned: a person was requested, so a person
    // answers.
    const photoRequest =
      requestsPropertyPhotos(leadText) && !requestsHumanContact(leadText);
    // A message that only points at a listing is answered with the
    // question the buyer asked just before it, for that listing.
    const pointsOnly =
      subjects.length > 0 &&
      referencesSharedListing(leadText) &&
      !looksLikeQuestion(leadText) &&
      !requestsHumanContact(leadText) &&
      !photoRequest;
    const question = pointsOnly
      ? ((await previousLeadQuestion(admin, conversation.id, leadText)) ??
        leadText)
      : leadText;
    const unavailableSubject = subjects.some((s) =>
      unavailableListingReply(null, s.title, s.status)
    );
    const briefOnFile =
      unavailableSubject &&
      !photoRequest &&
      (await hasRequirementOnFile(admin, accountId, contactRecord.id));
    let answer: LeadAnswer;
    let answers: LeadAnswer[];
    let answerSubjects: { title?: string | null }[];
    if (asksOnlyWhoWeAre(leadText)) {
      const sender = await resolveMessageSender(admin, accountId, [
        assignedAgentUserId,
        configOwnerUserId,
      ]);
      answer = {
        text: buildIdentityAnswer(
          messageSenderLabel(sender, 'en'),
          subjects.length === 1 && subjects[0].status === 'Available'
            ? subjects[0]
            : null
        ),
        source: 'listing',
        intent: 'identity',
      };
      answers = [answer];
      answerSubjects = subjects.slice(0, 1);
    } else if (photoRequest) {
      const sentPhotos = await sendSubjectPhotos({
        db: admin,
        accountId,
        userId: configOwnerUserId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        propertyIds: subjects.map((s) => s.id),
        requestText: leadText,
      });
      if (sentPhotos) return 'handled';
      const subject = subjects[0];
      const mayName =
        subject &&
        (await checkListingBeforeSend(admin, accountId, subject.id)) === 'ok';
      answer = {
        text: photoHandoverText(mayName ? subject.title : null),
        source: 'handover',
      };
      answers = [answer];
      answerSubjects = subjects.slice(0, 1);
    } else {
      const [{ data: qaConfig }, { data: showcaseSettings }] =
        await Promise.all([
          admin
            .from('whatsapp_config')
            .select('share_seller_final_price')
            .eq('account_id', accountId)
            .maybeSingle(),
          admin
            .from('showcase_settings')
            .select('contact_phone')
            .eq('account_id', accountId)
            .maybeSingle(),
        ]);
      answers = await Promise.all(
        (subjects.length > 0 ? subjects : [null]).map(async (subject) => {
          const [portalListings, botInstructions] = await Promise.all([
            subject
              ? subjectPortalListings(admin, accountId, subject.id)
              : Promise.resolve([]),
            retrieveBotInstructions(admin, {
              accountId,
              contactClassification:
                (contactRecord as { classification?: string | null })
                  .classification ?? null,
              listingType: subject?.listing_type ?? null,
              language:
                (contactRecord as { preferred_language?: string | null })
                  .preferred_language ?? null,
            }),
          ]);
          return answerLeadQuestion({
            accountId,
            question,
            property: subject,
            shareSellerFinalPrice: qaConfig?.share_seller_final_price === true,
            portalListings,
            botInstructions,
            contactPhone: showcaseSettings?.contact_phone ?? null,
            briefOnFile,
            requestExactLocation:
              subject && isListingLive(subject)
                ? () =>
                    fileChatLocationRequest(admin, {
                      accountId,
                      propertyId: subject.id,
                      contactId: contactRecord.id,
                      requesterName:
                        (contactRecord as { name?: string | null }).name ??
                        null,
                      requesterPhone: senderPhone,
                    })
                : undefined,
          });
        })
      );
      answer = mergeLeadAnswers(answers, subjects);
      answerSubjects = subjects;
    }

    const holdHandovers =
      answer.source === 'handover' &&
      (agentHandling ||
        (await handoverAlreadyPromised(admin, conversation.id)));
    const reply = holdHandovers
      ? withoutHandovers(answers, answerSubjects)
      : answer;

    if (reply) {
      // Every answer about one live listing carries its showcase link
      // until the thread holds one: a buyer sent a template with no
      // link in its body had nowhere to read what the bot left out.
      // Live as the showcase reads it: an unpublished or under-review
      // listing never opens from the link, so none is sent for it.
      const linkSubject =
        subjects.length === 1 && !photoRequest && isListingLive(subjects[0])
          ? subjects[0]
          : null;
      const text = linkSubject
        ? await withListingLink({
            db: admin,
            accountId,
            conversationId: conversation.id,
            contactId: contactRecord.id,
            property: linkSubject,
            text: reply.text,
          })
        : reply.text;
      const sent = await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        kind: 'text',
        senderType: 'bot',
        text,
      });

      await markBotInstructionsFired(
        admin,
        accountId,
        reply.appliedInstructionIds ?? []
      );

      if (reply.intent === 'availability' && briefOnFile && sent.success) {
        await sendRequirementConfirmAfterRegret({
          db: admin,
          accountId,
          userId: configOwnerUserId,
          contactId: contactRecord.id,
          conversationId: conversation.id,
        });
      }
    }

    if (answer.source === 'handover') {
      // The lead has been promised a person, so make sure one hears
      // about it: notification, the agent's own WhatsApp, and the
      // thread flagged for whoever is on duty.
      await createNotification({
        accountId,
        userId: assignedAgentUserId,
        type: 'new_message',
        title: `Question needs you: ${contactRecord.name || senderPhone}`,
        body: leadText.slice(0, 140),
        entityType: 'conversation',
        entityId: conversation.id,
        link: `/inbox?conversation=${conversation.id}`,
      });
      await relayLeadMessageToBridgedAgent({
        accountId,
        conversationId: conversation.id,
        leadName: contactRecord.name || senderPhone,
        body: leadText,
      });
      await admin
        .from('conversations')
        .update({ status: 'pending', updated_at: new Date().toISOString() })
        .eq('id', conversation.id)
        .eq('account_id', accountId)
        .select('id');
    }
    return 'handled';
  }
  return 'continue';
}
