import { SupabaseClient } from '@supabase/supabase-js';
import { mergeWinnerId } from '@/lib/contacts/merge-chain';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { lookupConversation } from '@/lib/conversations/resolve';
import { withContactConversationLease } from '@/lib/conversations/outbound-lease';
import { isWithinCustomerWindow } from '@/lib/whatsapp/customer-window';
import { templateButtonLabel } from '@/lib/whatsapp/template-copy';
import { buildListingFeedbackSections } from '@/lib/whatsapp/listing-feedback';
import { resolveSendLanguage } from '@/lib/whatsapp/template-language';
import type { InteractiveButton } from '@/lib/whatsapp/meta-api';
import {
  listingExceedsStatedBudget,
  STATED_BUDGET_COLUMNS,
  type StatedBudgetFields,
} from '@/lib/contacts/stated-budget';
import {
  messageSenderLabel,
  resolveMessageSender,
} from '@/lib/whatsapp/message-sender';

export function shareFeedbackButtons(propertyId: string): InteractiveButton[] {
  return [
    {
      id: `lfb_y_${propertyId}`,
      title: templateButtonLabel('feedback_perfect', 'en'),
    },
    {
      id: `lfb_n_${propertyId}`,
      title: templateButtonLabel('feedback_not_interested', 'en'),
    },
    { id: 'lfb_form', title: 'Update preferences' },
  ];
}

export async function findFeedbackSharePropertyId(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  contextMessageId: string | null
): Promise<string | null> {
  if (!contextMessageId) return null;
  const sharesOnPrompt = () =>
    db
      .from('property_shares')
      .select('property_id, contact_id')
      .eq('account_id', accountId)
      .eq('feedback_message_id', contextMessageId);
  const { data: first, error: firstError } = await sharesOnPrompt()
    .limit(1)
    .maybeSingle();
  const propertyId = (first?.property_id as string | null | undefined) ?? null;
  const shareContactId =
    (first?.contact_id as string | null | undefined) ?? null;
  if (firstError || !propertyId || !shareContactId) return null;
  if (
    shareContactId !== contactId &&
    (await mergeWinnerId(db, accountId, shareContactId)) !== contactId
  ) {
    return null;
  }
  const { data: other, error: otherError } = await sharesOnPrompt()
    .or(`property_id.is.null,property_id.neq.${propertyId}`)
    .limit(1)
    .maybeSingle();
  return otherError || other ? null : propertyId;
}

const MAX_LISTED_PROPERTIES = 3;
export const SHARE_FEEDBACK_CLAIM_STALE_MS = 15 * 60 * 1000;
export const SHARE_FEEDBACK_CLAIM_GRACE_MS = 30 * 60 * 1000;

/**
 * Finds property shares to buyers that are older than 30 minutes and have
 * not yet received a feedback request or had a reply from the buyer.
 */
export async function processShareFeedbackFollowups(
  db: SupabaseClient
): Promise<number> {
  const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  // Don't go back forever, just the last 2 hours to avoid spamming old shares
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const claimGraceStart = new Date(
    Date.now() - 2 * 60 * 60 * 1000 - SHARE_FEEDBACK_CLAIM_GRACE_MS
  ).toISOString();

  // Find pending shares for buyers (not agents)
  const { data: shares, error } = await db
    .from('property_shares')
    .select(
      `
      id,
      account_id,
      contact_id,
      property_id,
      created_at,
      created_by,
      contacts!inner(id, name)
    `
    )
    .eq('feedback_status', 'pending')
    .eq('recipient_kind', 'buyer')
    .lte('created_at', thirtyMinsAgo)
    .or(
      `created_at.gte.${twoHoursAgo},and(feedback_sent_at.not.is.null,created_at.gte.${claimGraceStart})`
    )
    .limit(50);

  if (error) {
    console.error('[share-feedback] Failed to fetch pending shares:', error);
    return 0;
  }

  if (!shares || shares.length === 0) return 0;

  const byContact = new Map<string, PendingShare[]>();
  for (const share of shares as PendingShare[]) {
    const key = `${share.account_id}:${share.contact_id}`;
    byContact.set(key, [...(byContact.get(key) ?? []), share]);
  }

  let sentCount = 0;

  for (const group of byContact.values()) {
    const claimedAt = new Date().toISOString();
    const claimed: PendingShare[] = [];
    for (const share of group) {
      if (await claimShare(db, share, claimedAt)) claimed.push(share);
    }
    if (claimed.length === 0) continue;

    const { account_id: accountId, contact_id: contactId } = claimed[0];
    const outcome = await withContactConversationLease(
      db,
      accountId,
      contactId,
      () => sendShareFeedback(db, claimed)
    );
    if (outcome.status === 'ran' && outcome.value === 'sent') {
      sentCount++;
    } else if (outcome.status !== 'ran' || outcome.value === 'retry') {
      await db
        .from('property_shares')
        .update({ feedback_sent_at: null })
        .in(
          'id',
          claimed.map((share) => share.id)
        )
        .eq('account_id', accountId)
        .eq('feedback_status', 'pending')
        .eq('feedback_sent_at', claimedAt);
    }
  }

  return sentCount;
}

interface PendingShare {
  id: string;
  account_id: string;
  contact_id: string;
  property_id: string | null;
  created_at: string;
  created_by?: string | null;
}

interface SharedProperty {
  id: string;
  title: string | null;
  price: number | null;
  rent_per_month: number | null;
  listing_type: string | null;
}

async function claimShare(
  db: SupabaseClient,
  share: PendingShare,
  claimedAt: string
): Promise<boolean> {
  const staleBefore = new Date(
    Date.now() - SHARE_FEEDBACK_CLAIM_STALE_MS
  ).toISOString();
  const { data, error } = await db
    .from('property_shares')
    .update({ feedback_sent_at: claimedAt })
    .eq('id', share.id)
    .eq('account_id', share.account_id)
    .eq('feedback_status', 'pending')
    .or(`feedback_sent_at.is.null,feedback_sent_at.lt.${staleBefore}`)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error(`[share-feedback] Failed to claim share ${share.id}:`, error);
  }
  return !error && !!data;
}

async function skipShares(
  db: SupabaseClient,
  shares: PendingShare[]
): Promise<void> {
  if (shares.length === 0) return;
  await db
    .from('property_shares')
    .update({ feedback_status: 'skipped', feedback_sent_at: null })
    .in(
      'id',
      shares.map((share) => share.id)
    )
    .eq('account_id', shares[0].account_id);
}

/** One request for everything a contact was sent: a shortlist of three
 *  used to earn three follow-ups in the same second. */
async function sendShareFeedback(
  db: SupabaseClient,
  claimed: PendingShare[]
): Promise<'sent' | 'skipped' | 'retry'> {
  const { account_id: accountId, contact_id: contactId } = claimed[0];
  const { conversation, error: replyError } = await lookupConversation<{
    last_customer_message_at: string | null;
  }>(db, {
    accountId,
    contactId,
    columns: 'last_customer_message_at',
  });

  if (replyError) {
    console.error(
      `[share-feedback] Failed to check replies for contact ${contactId}:`,
      replyError
    );
    return 'retry';
  }

  const lastReplyAt = conversation?.last_customer_message_at;
  const answered = claimed.filter(
    (share) => !!lastReplyAt && lastReplyAt >= share.created_at
  );
  await skipShares(db, answered);
  const unanswered = claimed.filter((share) => !answered.includes(share));
  if (unanswered.length === 0) return 'skipped';

  const { data: config } = await db
    .from('whatsapp_config')
    .select('user_id')
    .eq('account_id', accountId)
    .maybeSingle();
  if (!config) return 'retry';

  const { data: contactRow } = await db
    .from('contacts')
    .select(`preferred_language, assigned_agent_id, ${STATED_BUDGET_COLUMNS}`)
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  const contact = contactRow as unknown as
    | (StatedBudgetFields & {
        name: string | null;
        preferred_language: string | null;
        assigned_agent_id: string | null;
      })
    | null;
  if (!contact) return 'retry';

  const properties = new Map<string, SharedProperty>();
  for (const share of unanswered) {
    if (!share.property_id || properties.has(share.property_id)) continue;
    const { data, error: propertyError } = await db
      .from('properties')
      .select('id, title, price, rent_per_month, listing_type')
      .eq('id', share.property_id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (propertyError) {
      console.error(
        `[share-feedback] Failed to load the property for share ${share.id}:`,
        propertyError
      );
      return 'retry';
    }
    if (data) properties.set(share.property_id, data as SharedProperty);
  }

  const propertyOf = (share: PendingShare): SharedProperty | null =>
    (share.property_id && properties.get(share.property_id)) || null;
  const overBudget = unanswered.filter((share) =>
    listingExceedsStatedBudget(propertyOf(share), contact)
  );
  await skipShares(db, overBudget);
  const shares = unanswered.filter((share) => !overBudget.includes(share));
  if (shares.length === 0) return 'skipped';

  const {
    buildShareFeedbackParams,
    buildShareFeedbackButtonsBody,
    buildShareFeedbackListBody,
    shareFeedbackFirstName,
    pickShareFeedbackTemplate,
    renderShareFeedbackBody,
    SHARE_FEEDBACK_TEMPLATE_NAMES,
  } = await import('./share-feedback-template');

  const { data: templates } = await db
    .from('message_templates')
    .select('name, language, category, status, body_text')
    .eq('account_id', accountId)
    .in('name', SHARE_FEEDBACK_TEMPLATE_NAMES)
    .eq('status', 'APPROVED');

  const templateRow = pickShareFeedbackTemplate(templates || []);
  const templateName = templateRow?.name || SHARE_FEEDBACK_TEMPLATE_NAMES[0];
  const templateLanguage =
    templateRow?.language || contact.preferred_language || 'en_US';

  const sender = await resolveMessageSender(db, accountId, [
    shares.find((share) => share.created_by)?.created_by,
    contact.assigned_agent_id as string | null | undefined,
  ]);
  const params = buildShareFeedbackParams(
    contact.name,
    messageSenderLabel(sender, templateLanguage),
    templateRow?.body_text as string | null | undefined
  );

  const freeForm =
    isWithinCustomerWindow(lastReplyAt) &&
    (await resolveSendLanguage(db, accountId, contactId)) === 'en';
  const named = freeForm
    ? [...new Set(shares.map(propertyOf))].filter(
        (property): property is SharedProperty => !!property?.title
      )
    : [];
  const allNamed =
    named.length > 0 && shares.every((share) => !!propertyOf(share)?.title);
  const base = {
    accountId,
    userId: config.user_id,
    contactId,
    senderType: 'bot' as const,
    customDbClient: db,
  };
  const firstName = shareFeedbackFirstName(contact.name);

  let feedbackMessageId: string | null = null;
  try {
    const result = !allNamed
      ? await sendWhatsAppMessageAndPersist({
          ...base,
          kind: 'template',
          templateName,
          templateLanguage,
          templateParams: params,
          text: renderShareFeedbackBody(
            params,
            templateLanguage,
            templateRow?.body_text as string | null | undefined
          ),
        })
      : named.length === 1
        ? await sendWhatsAppMessageAndPersist({
            ...base,
            kind: 'interactive',
            interactiveType: 'buttons',
            interactiveBody: buildShareFeedbackButtonsBody(
              firstName,
              named[0].title ?? '',
              messageSenderLabel(sender, 'en')
            ),
            interactiveButtons: shareFeedbackButtons(named[0].id),
          })
        : await sendWhatsAppMessageAndPersist({
            ...base,
            kind: 'interactive',
            interactiveType: 'list',
            interactiveBody: buildShareFeedbackListBody(
              firstName,
              named
                .slice(0, MAX_LISTED_PROPERTIES)
                .map((property) => property.title ?? ''),
              messageSenderLabel(sender, 'en')
            ),
            interactiveButtonLabel: 'Pick one',
            interactiveSections: buildListingFeedbackSections(
              named.slice(0, MAX_LISTED_PROPERTIES).map(({ id, title }) => ({
                property: { id, title: title ?? '' },
              })),
              { includeFormRow: true }
            ),
          });
    if (result?.success === false) {
      console.error(
        `[share-feedback] Feedback request to contact ${contactId} was not sent:`,
        result.error
      );
      return 'retry';
    }
    feedbackMessageId = result?.whatsappMessageId ?? null;
  } catch (err) {
    console.error(
      `[share-feedback] Failed to send feedback request to contact ${contactId}:`,
      err
    );
    return 'retry';
  }

  const sentAt = new Date().toISOString();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { error: markError } = await db
      .from('property_shares')
      .update({
        feedback_status: 'sent',
        feedback_sent_at: sentAt,
        feedback_message_id: feedbackMessageId,
      })
      .in(
        'id',
        shares.map((share) => share.id)
      )
      .eq('account_id', accountId);
    if (!markError) break;
    console.error(
      `[share-feedback] Failed to mark shares to contact ${contactId} sent (attempt ${attempt}):`,
      markError
    );
  }
  return 'sent';
}
