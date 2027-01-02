import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkListingBeforeSend,
  HIDDEN_LISTING_SEND_MESSAGE,
  isListingHidden,
  LISTING_SEND_REFUSALS,
} from '@/lib/moderation/listing-hold';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import {
  findConversation,
  resolveConversationId,
} from '@/lib/conversations/resolve';
import { truncateParametersToBudget } from '@/lib/whatsapp/template-send-builder';
import { isReengagementError } from '@/lib/whatsapp/customer-window';
import {
  resolveSendLanguage,
  isLanguageFallback,
} from '@/lib/whatsapp/template-language';
import {
  PROPERTY_SHARE_TEMPLATE_NAMES,
  pickPropertyShareTemplate,
  propertyShareParams,
  shareHeaderImage,
} from '@/lib/whatsapp/property-share-template';
import {
  messageSenderLabel,
  resolveMessageSender,
} from '@/lib/whatsapp/message-sender';
import {
  accountBrandImage,
  accountBrandName,
  accountPropertyShowcaseUrl,
  ensureTrackedPropertyShowcaseLink,
  trackedPropertyButtonParam,
} from '@/lib/showcase/account-showcase-url';
import { storagePublicUrl } from '@/lib/storage/url';
import { captureJourneyItems } from '@/lib/journey/capture-server';
import type { MessageTemplate, Property } from '@/types';

// One property share to one contact through the account's WhatsApp
// Business number, template-first: an open 24-hour service window sends
// the caller-composed free-form message; a closed window sends the
// pre-approved property-details template instead of dead-ending. Only
// when the window is closed AND the template isn't approved does the
// share come back unsent, carrying the template's status so callers can
// say "pending approval" vs "never set up".
//
// Extracted from /api/whatsapp/share-property so the approve route can
// run the same send without a second HTTP hop from the client — these
// rules are subtle enough that a second copy would drift.

const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

export type ShareLedgerChannel = 'whatsapp' | 'email';

export interface ShareLedgerOptions {
  /** How the listing went out. Defaults to whatsapp. */
  channel?: ShareLedgerChannel;
  /** A deliberate one-to-one share lands on the journey map at once;
   *  otherwise the pair waits in the Captured tray. */
  journeyVisible?: boolean;
}

/** Property share ledger row for a confirmed send — the same table the
 *  web share dialog writes through src/lib/inventory/share-log.ts, so
 *  the Matching Contacts list marks a recipient as already contacted
 *  whichever surface sent it. The pair is captured onto the contact's
 *  journey in the same call: recording a share and putting it on the
 *  journey were two steps once, and every surface but one forgot the
 *  second. The ledger's own insert trigger (journey_capture_from_share)
 *  makes the same capture for a row written by anything else, reading
 *  journey_visible off the row; the call here still covers a pair that
 *  was removed from the journey after an earlier share. Best-effort: a
 *  ledger failure must never turn a delivered message into a reported
 *  error. */
export async function logPropertyShare(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  propertyId: string,
  contactId: string,
  classification?: string | null,
  options: ShareLedgerOptions = {}
): Promise<boolean> {
  let recorded = true;
  const recipientClassification =
    classification === undefined
      ? (
          await db
            .from('contacts')
            .select('classification')
            .eq('id', contactId)
            .eq('account_id', accountId)
            .maybeSingle()
        ).data?.classification
      : classification;
  const { error } = await db.from('property_shares').upsert(
    {
      account_id: accountId,
      property_id: propertyId,
      contact_id: contactId,
      recipient_kind: recipientClassification === 'Agent' ? 'agent' : 'buyer',
      channel: options.channel ?? 'whatsapp',
      created_by: userId,
      journey_visible: Boolean(options.journeyVisible),
    },
    { onConflict: 'account_id,property_id,contact_id', ignoreDuplicates: true }
  );
  if (error) {
    recorded = false;
    console.error('[share-property-send] share ledger failed:', error.message);
  } else {
    await stampLastShared(db, accountId, contactId, [propertyId]);
  }

  try {
    const capture = await captureJourneyItems(db, {
      accountId,
      userId,
      pairs: [{ contactId, propertyId }],
      source: 'whatsapp_share',
      hidden: !options.journeyVisible,
    });
    if (capture.error) {
      recorded = false;
      console.error(
        '[share-property-send] journey capture failed:',
        capture.error
      );
    }
  } catch (err) {
    recorded = false;
    console.error('[share-property-send] journey capture threw:', err);
  }
  return recorded;
}

/**
 * The same ledger row for a batch the BOT sent — an alert shortlist, a
 * follow-up, a preference reply.
 *
 * Until this existed the ledger only knew about shares a person made
 * from the web app, so an automated shortlist could re-offer a listing
 * an agent had sent by hand weeks earlier: one went out to a buyer on
 * 11 July and came back as "here's one that fits" on 23 August, because
 * the only guard compared titles against the last few bot messages in
 * the thread. What was sent has to outlive the window it was sent in.
 *
 * The pairs are captured onto the journey too, hidden: a shortlist the
 * bot picked is evidence the buyer saw the listing, not yet a branch
 * the agent chose to track.
 *
 * Best-effort, like its single-row twin: a ledger failure must never
 * turn a delivered message into a reported error.
 */
async function stampLastShared(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  propertyIds: string[]
): Promise<void> {
  const { error } = await db
    .from('property_shares')
    .update({ last_shared_at: new Date().toISOString() })
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .in('property_id', propertyIds);
  if (error)
    console.error(
      '[share-property-send] last-shared stamp failed:',
      error.message
    );
}

export async function logListingsSent(
  db: SupabaseClient,
  accountId: string,
  userId: string | null,
  contactId: string,
  propertyIds: string[]
): Promise<void> {
  if (propertyIds.length === 0) return;
  try {
    const { data: contact } = await db
      .from('contacts')
      .select('classification')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle();
    const unique = [...new Set(propertyIds)];
    const { error } = await db.from('property_shares').upsert(
      unique.map((propertyId) => ({
        account_id: accountId,
        property_id: propertyId,
        contact_id: contactId,
        recipient_kind: contact?.classification === 'Agent' ? 'agent' : 'buyer',
        channel: 'whatsapp',
        created_by: userId,
        journey_visible: false,
      })),
      {
        onConflict: 'account_id,property_id,contact_id',
        ignoreDuplicates: true,
      }
    );
    if (error)
      console.error(
        '[share-property-send] bot share ledger failed:',
        error.message
      );
    else await stampLastShared(db, accountId, contactId, unique);
    const capture = await captureJourneyItems(db, {
      accountId,
      userId,
      pairs: unique.map((propertyId) => ({ contactId, propertyId })),
      source: 'whatsapp_share',
      hidden: true,
    });
    if (capture.error)
      console.error(
        '[share-property-send] bot journey capture failed:',
        capture.error
      );
  } catch (err) {
    console.error('[share-property-send] bot share ledger threw:', err);
  }
}

/** Has this lead ever been sent a listing? The read side of the ledger
 *  above, cheap enough to ask on an inbound. */
export async function hasBeenSentAListing(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('property_shares')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error(
      '[share-property-send] share ledger read failed:',
      error.message
    );
    return false;
  }
  return Boolean(data);
}

/** Renders a template body with its params, for the persisted text. */
function resolveTemplateBodyText(bodyTemplateText: string, params: string[]) {
  return bodyTemplateText.replace(/\{\{(\d+)\}\}/g, (match, numberStr) => {
    const idx = parseInt(numberStr) - 1;
    return idx >= 0 && idx < params.length ? params[idx] : match;
  });
}

/** The contact's conversation (newest first) and whether the 24-hour
 *  window is open — one shape so both send paths share the lookup. */
async function sessionState(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<{ conversationId: string | null; open: boolean }> {
  const conv = await findConversation<{ id: string }>(db, {
    accountId,
    contactId,
    columns: 'id',
  });
  if (!conv) return { conversationId: null, open: false };

  const since = new Date(Date.now() - SESSION_WINDOW_MS).toISOString();
  const { count } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv.id)
    .eq('sender_type', 'customer')
    .gte('created_at', since);
  return { conversationId: conv.id, open: (count ?? 0) > 0 };
}

export interface SharePropertyOutcome {
  sent: boolean;
  channel?: 'freeform' | 'template';
  conversationId: string | null;
  /** Set when nothing went out: the alert template's status, or 'NONE'. */
  templateStatus?: string;
  /** A free-form attempt that Meta rejected for being out of window. */
  freeformError?: string;
  /** A real send failure — the caller should surface this, not retry. */
  error?: string;
}

export async function sendPropertyToContact(opts: {
  accountId: string;
  userId: string;
  contactId: string;
  contactName: string | null;
  contactClassification?: string | null;
  property: Property;
  message: string;
  headerImage?: string | null;
}): Promise<SharePropertyOutcome> {
  const { accountId, userId, contactId, contactName, property, message } = opts;
  if (isListingHidden(property)) {
    return {
      sent: false,
      conversationId: null,
      error: HIDDEN_LISTING_SEND_MESSAGE,
    };
  }
  const chosenHeader = opts.headerImage
    ? storagePublicUrl(opts.headerImage)
    : null;
  const db = supabaseAdmin();
  const { conversationId: existingConvId, open } = await sessionState(
    db,
    accountId,
    contactId
  );

  const conversationIdAfterSend = async (): Promise<string | null> => {
    if (existingConvId) return existingConvId;
    const { conversationId } = await sessionState(db, accountId, contactId);
    return conversationId;
  };

  // One lookup, whichever branch ends up sending: the open-window path
  // puts it inline, the template path puts it in the header, and a
  // free-form attempt that hits a closed window falls through to the
  // second having already resolved it.
  const brandImageOnce = accountBrandImage(db, accountId);
  const trackedShowcaseUrlOnce = accountPropertyShowcaseUrl(
    db,
    accountId,
    property,
    contactId
  );

  const refusal = async (photoSent = false) => {
    const check = await checkListingBeforeSend(db, accountId, property.id);
    if (check === 'ok') return null;
    return {
      sent: false,
      conversationId: existingConvId,
      error: photoSent
        ? `${LISTING_SEND_REFUSALS[check]} Its photo had already gone out.`
        : LISTING_SEND_REFUSALS[check],
    };
  };

  let photoSent = false;
  let freeformError: string | undefined;
  if (open) {
    // Lead with the photo here too. The template path below has always
    // put the listing's image in its header; the open-window path sent
    // the same listing as a wall of text, so which channel carried a
    // share decided whether the buyer saw the property. Same choice as
    // the Radar alert: image first, then the composed message.
    //
    // Best-effort — a photo that will not send must never cost the
    // share. The text goes out either way.
    const inlineImage =
      chosenHeader ??
      shareHeaderImage({
        images: property.images,
        brandImage: await brandImageOnce,
      });
    if (inlineImage) {
      const refused = await refusal();
      if (refused) return refused;
      const img = await sendWhatsAppMessageAndPersist({
        accountId,
        userId,
        contactId,
        conversationId: existingConvId ?? undefined,
        kind: 'media',
        mediaKind: 'image',
        mediaLink: inlineImage,
        mediaCaption: property.title,
        senderType: 'agent',
      });
      photoSent = img.success || Boolean(img.reachedMeta);
      if (!img.success) {
        console.error('[share-property-send] photo send failed:', img.error);
      }
    }
    const trackedShowcaseUrl = await trackedShowcaseUrlOnce;
    const refused = await refusal(photoSent);
    if (refused) return refused;
    const res = await sendWhatsAppMessageAndPersist({
      accountId,
      userId,
      contactId,
      conversationId: existingConvId ?? undefined,
      kind: 'text',
      text: ensureTrackedPropertyShowcaseLink(
        message,
        property,
        contactId,
        trackedShowcaseUrl
      ),
      senderType: 'agent',
    });
    if (res.success) {
      await logPropertyShare(
        db,
        accountId,
        userId,
        property.id,
        contactId,
        opts.contactClassification,
        { journeyVisible: true }
      );
      return {
        sent: true,
        channel: 'freeform',
        conversationId: await conversationIdAfterSend(),
      };
    }
    // The window can close between the check and the send — Meta's
    // re-engagement rejection falls through to the template path
    // instead of surfacing as a failure. Anything else is a real error.
    if (!isReengagementError(res.error)) {
      return {
        sent: false,
        conversationId: existingConvId,
        error: res.error || 'Failed to send',
      };
    }
    freeformError = res.error;
  }

  // Every candidate name, not just the current one: a rename ships the
  // branded template under a name Meta has not ruled on, and the
  // previously approved row has to keep sending until it clears. The
  // latest row of ANY status is kept so "not created yet" stays
  // distinguishable from "pending Meta approval" (same lookup as radar).
  const { data: templateRows } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .in('name', PROPERTY_SHARE_TEMPLATE_NAMES)
    .order('last_submitted_at', { ascending: false, nullsFirst: false });
  const candidates = (templateRows || []) as MessageTemplate[];
  const latestTemplate = candidates[0] ?? null;

  // Lead with the listing's own photo, or the account's brand card when
  // it has none — a property message that leads with the property is a
  // different message from one that does not, and the header is a
  // send-time parameter so it costs nothing at the category level.
  const [brandImage, brandName, language] = await Promise.all([
    brandImageOnce,
    accountBrandName(db, accountId),
    resolveSendLanguage(db, accountId, contactId),
  ]);
  const headerImage =
    chosenHeader ?? shareHeaderImage({ images: property.images, brandImage });
  const pickedTemplate = pickPropertyShareTemplate(candidates, {
    hasImage: Boolean(headerImage),
    language,
  });
  const alertTemplate = pickedTemplate?.buttons?.some(
    (button) => button.type === 'URL' && button.url.includes('{{1}}')
  )
    ? pickedTemplate
    : null;
  if (isLanguageFallback(alertTemplate, language)) {
    // Not an error — the send still goes out. But an account that set a
    // language and never approved a variant for it has a gap only this
    // line will ever show them.
    console.warn(
      `[share-property-send] no approved ${language} variant for account ${accountId}; sent ${alertTemplate?.language ?? 'none'}`
    );
  }

  if (!alertTemplate) {
    // Ensure a conversation exists so the client's "Open chat" fallback
    // has a thread to land in (the inbox hides message-less rows).
    let conversationId = existingConvId;
    if (!conversationId) {
      conversationId = await resolveConversationId(db, {
        accountId,
        contactId,
        userId,
      });
    }
    return {
      sent: false,
      conversationId,
      templateStatus: latestTemplate?.status ?? 'NONE',
      ...(freeformError ? { freeformError } : {}),
    };
  }

  // Param count follows the template's NAME: the signed revisions
  // carry the brokerage as {{2}}, their approved predecessors do not,
  // and Meta rejects a send that hands either the wrong number.
  const sender = await resolveMessageSender(db, accountId, [userId], brandName);
  const params = propertyShareParams(
    alertTemplate.name,
    contactName,
    property,
    messageSenderLabel(sender, alertTemplate.language)
  );
  const bodyParams = truncateParametersToBudget(alertTemplate.body_text, [
    ...params,
  ]);
  const buttonParams: Record<number, string> = {};
  (alertTemplate.buttons ?? []).forEach((btn, idx) => {
    if (btn.type === 'URL' && btn.url.includes('{{1}}')) {
      // v= attributes portal opens to this contact in Showcase Pulse.
      buttonParams[idx] = trackedPropertyButtonParam(
        btn.url,
        property,
        contactId
      );
    }
  });
  const refused = await refusal(photoSent);
  if (refused) return refused;
  const res = await sendWhatsAppMessageAndPersist({
    accountId,
    userId,
    contactId,
    conversationId: existingConvId ?? undefined,
    kind: 'template',
    senderType: 'agent',
    templateName: alertTemplate.name,
    templateLanguage: alertTemplate.language || 'en_US',
    templateParams: bodyParams,
    messageParams: {
      body: bodyParams,
      ...(Object.keys(buttonParams).length > 0 ? { buttonParams } : {}),
      // Only meaningful to a template with a media header; the text one
      // ignores it, so both branches send the same call.
      ...(headerImage ? { headerMediaUrl: headerImage } : {}),
    },
    templateRow: alertTemplate,
    text: resolveTemplateBodyText(alertTemplate.body_text, bodyParams),
  });
  if (!res.success) {
    return {
      sent: false,
      conversationId: existingConvId,
      error: res.error || 'Failed to send',
    };
  }
  await logPropertyShare(
    db,
    accountId,
    userId,
    property.id,
    contactId,
    opts.contactClassification,
    { journeyVisible: true }
  );
  return {
    sent: true,
    channel: 'template',
    conversationId: await conversationIdAfterSend(),
  };
}
