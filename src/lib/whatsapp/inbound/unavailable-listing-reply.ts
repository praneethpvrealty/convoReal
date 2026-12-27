import type { SupabaseClient } from '@supabase/supabase-js';
import { unavailableListingReply } from '@/lib/inventory/listing-status';
import { unavailableListingReplyWithShowcaseVariants } from '@/lib/inventory/unavailable-reply';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { listingTitleForMessage } from '@/lib/inventory/listing-title';
import { ENQUIRY_NOTICE_TEMPLATE_NAMES } from '@/lib/whatsapp/enquiry-notice-template';
import { LISTING_AVAILABILITY_TEMPLATE_NAME } from '@/lib/whatsapp/listing-availability-template';
import { sendRequirementConfirmAfterRegret } from '@/lib/whatsapp/unavailable-brief-followup';

// The one answer a lead gets, inside their window, for a listing that
// has left the market — whichever bot path they reached it through: a
// "Send more details" tap, the share-yes button, a shortlist pick, a
// photo request, an enquiry-card approval. Said once: the lead who
// already holds this exact reply in the thread hears nothing again.

export type UnavailableListingReplyOutcome = 'sent' | 'already_told' | 'failed';

const NOTICE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** The status notice template a portal enquiry is answered with says
 *  the same thing in other words, naming the listing. */
async function noticeAlreadyHeld(
  db: SupabaseClient,
  conversationId: string,
  propertyTitle: string | null
): Promise<boolean> {
  const title = listingTitleForMessage(propertyTitle);
  if (!title) return false;
  const { data } = await db
    .from('messages')
    .select('content_text')
    .eq('conversation_id', conversationId)
    .in('template_name', [
      ...ENQUIRY_NOTICE_TEMPLATE_NAMES,
      LISTING_AVAILABILITY_TEMPLATE_NAME,
    ])
    .neq('status', 'failed')
    .gte('created_at', new Date(Date.now() - NOTICE_LOOKBACK_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(10);
  return ((data ?? []) as { content_text: string | null }[]).some((row) =>
    row.content_text?.includes(title)
  );
}

export async function replyListingUnavailableOnce(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string | null | undefined;
  contactId: string;
  conversationId: string;
  toPhone?: string;
  /** Looked up when not supplied. */
  contactName?: string | null;
  property: {
    title: string | null;
    status: string | null | undefined;
    listing_type?: string | null;
  };
}): Promise<UnavailableListingReplyOutcome | null> {
  const { db, accountId, userId, contactId, conversationId, property } = args;
  if (!unavailableListingReply(null, property.title, property.status))
    return null;

  const contactName =
    args.contactName !== undefined
      ? args.contactName
      : (((
          await db
            .from('contacts')
            .select('name')
            .eq('id', contactId)
            .eq('account_id', accountId)
            .maybeSingle()
        ).data?.name as string | null | undefined) ?? null);

  const built = await unavailableListingReplyWithShowcaseVariants({
    db,
    accountId,
    contactId,
    contactName,
    propertyTitle: property.title,
    status: property.status,
    listingType: property.listing_type,
  });
  if (!built) return null;
  const { reply, variants } = built;

  const { data: alreadyTold } = await db
    .from('messages')
    .select('id')
    .eq('conversation_id', conversationId)
    .in('content_text', variants)
    .neq('status', 'failed')
    .limit(1)
    .maybeSingle();
  if (alreadyTold) return 'already_told';
  if (await noticeAlreadyHeld(db, conversationId, property.title))
    return 'already_told';

  const result = await sendWhatsAppMessageAndPersist({
    accountId,
    userId,
    contactId,
    conversationId,
    ...(args.toPhone ? { toPhone: args.toPhone } : {}),
    kind: 'text',
    senderType: 'bot',
    text: reply,
  });
  // A send Meta accepted is a message the lead has, whatever failed
  // after it; anything else left them with nothing, and the caller
  // must not claim otherwise.
  if (result.success || result.reachedMeta) {
    if (userId) {
      await sendRequirementConfirmAfterRegret({
        db,
        accountId,
        userId,
        contactId,
        conversationId,
      });
    }
    return 'sent';
  }
  console.error(
    `[unavailable-listing-reply] regret to contact ${contactId} failed: ${result.error}`
  );
  return 'failed';
}
