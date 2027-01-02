import { SupabaseClient } from '@supabase/supabase-js';
import { listingForBuyer } from '@/lib/moderation/listing-hold';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { isReengagementError } from '@/lib/whatsapp/customer-window';
import { unavailableListingReply } from '@/lib/inventory/listing-status';
import { accountShowcaseBrowseUrl } from '@/lib/showcase/account-showcase-url';
import {
  hasRequirementOnFile,
  sendRequirementConfirmAfterRegret,
} from '@/lib/whatsapp/unavailable-brief-followup';
import {
  buildEnquiryNoticeParams,
  enquiryNoticeParamCount,
  pickEnquiryNoticeTemplate,
  ENQUIRY_NOTICE_TEMPLATE_NAMES,
} from '@/lib/whatsapp/enquiry-notice-template';
import {
  buildListingAvailabilityParams,
  LISTING_AVAILABILITY_TEMPLATE_NAME,
  pickListingAvailabilityTemplate,
} from '@/lib/whatsapp/listing-availability-template';
import {
  narrowToLanguage,
  resolveSendLanguage,
} from '@/lib/whatsapp/template-language';
import { languageForMetaCode } from '@/lib/languages';
import type { MessageTemplate, Property } from '@/types';

export type UnavailableListingOutcome =
  | 'available'
  | 'text'
  | 'template'
  | 'no_template'
  | 'window_closed'
  | 'failed';

export function enquiryNoticeSendParams(
  templateName: string,
  contactName: string | null | undefined,
  property: Property,
  brandName: string | null
): string[] {
  const [name, brand, described] = buildEnquiryNoticeParams(
    contactName,
    property,
    brandName
  );
  return enquiryNoticeParamCount(templateName) === 2
    ? [name, described]
    : [name, brand, described];
}

export async function sendUnavailableListingReply({
  supabase,
  accountId,
  userId,
  contactId,
  conversationId,
  leadName,
  propertyId,
  templateFallback = true,
}: {
  supabase: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string | null;
  leadName: string;
  propertyId: string;
  /** False when the lead already holds the status notice template, so a
   *  closed window ends here instead of sending it a second time. */
  templateFallback?: boolean;
}): Promise<UnavailableListingOutcome> {
  const { data: found } = await supabase
    .from('properties')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', propertyId)
    .maybeSingle();
  if (!found) return 'available';
  const property = listingForBuyer(found as Property);

  if (
    !unavailableListingReply(
      leadName,
      (property as Property).title,
      (property as Property).status
    )
  )
    return 'available';
  const [showcaseUrl, briefOnFile] = await Promise.all([
    accountShowcaseBrowseUrl(supabase, accountId, contactId),
    hasRequirementOnFile(supabase, accountId, contactId),
  ]);
  const reply = unavailableListingReply(
    leadName,
    (property as Property).title,
    (property as Property).status,
    showcaseUrl,
    briefOnFile,
    (property as Property).listing_type
  );
  if (!reply) return 'available';

  const base = {
    accountId,
    userId,
    contactId,
    conversationId: conversationId ?? undefined,
    senderType: 'bot' as const,
    customDbClient: supabase,
  };

  const textResult = await sendWhatsAppMessageAndPersist({
    ...base,
    kind: 'text',
    text: reply,
  });
  // A send Meta accepted is a message the lead has: a failure after
  // that (persistence, bookkeeping) must not earn them a second one.
  if (textResult.success || textResult.reachedMeta) {
    if (briefOnFile) {
      await sendRequirementConfirmAfterRegret({
        db: supabase,
        accountId,
        userId,
        contactId,
        conversationId,
      });
    }
    return 'text';
  }
  if (!isReengagementError(textResult.error)) {
    console.error(
      `[lead-webhook] Unavailable-listing reply failed for contact ${contactId}: ${textResult.error}`
    );
    return 'failed';
  }
  if (!templateFallback) return 'window_closed';

  const { data: current, error: currentError } = await supabase
    .from('properties')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', propertyId)
    .maybeSingle();
  if (currentError) {
    console.error(
      `[lead-webhook] Listing not re-read before the status notice for contact ${contactId}: ${currentError.message}`
    );
    return 'failed';
  }
  const listing = current ? listingForBuyer(current as Property) : null;
  if (
    !listing ||
    !unavailableListingReply(leadName, listing.title, listing.status)
  ) {
    return 'available';
  }

  const canBecomeAvailable = listing.status !== 'Sold';
  const [{ data: rows }, language, { data: account }] = await Promise.all([
    supabase
      .from('message_templates')
      .select('*')
      .eq('account_id', accountId)
      .in('name', [
        ...(canBecomeAvailable ? [LISTING_AVAILABILITY_TEMPLATE_NAME] : []),
        ...ENQUIRY_NOTICE_TEMPLATE_NAMES,
      ])
      .eq('status', 'APPROVED'),
    resolveSendLanguage(supabase, accountId, contactId),
    supabase.from('accounts').select('name').eq('id', accountId).maybeSingle(),
  ]);
  const approved = (rows ?? []) as MessageTemplate[];
  const inLanguage = (family: MessageTemplate[]) =>
    narrowToLanguage(family, language, { preferUtility: true }).filter(
      (row) => (row.category ?? '').toUpperCase() === 'UTILITY'
    );
  const availabilityTemplate = canBecomeAvailable
    ? pickListingAvailabilityTemplate(
        inLanguage(
          approved.filter(
            (row) => row.name === LISTING_AVAILABILITY_TEMPLATE_NAME
          )
        )
      )
    : null;
  const template =
    availabilityTemplate ??
    pickEnquiryNoticeTemplate(
      inLanguage(
        approved.filter(
          (row) => row.name !== LISTING_AVAILABILITY_TEMPLATE_NAME
        )
      )
    );
  if (!template) {
    console.warn(
      `[lead-webhook] No approved listing status notice template — contact ${contactId} was not told the listing is ${listing.status}`
    );
    return 'no_template';
  }

  const brandName = (account as { name?: string | null } | null)?.name ?? null;
  const params: string[] = availabilityTemplate
    ? buildListingAvailabilityParams(
        leadName,
        listing,
        brandName,
        languageForMetaCode(template.language || 'en') ?? 'en'
      )
    : enquiryNoticeSendParams(template.name, leadName, listing, brandName);
  const templateResult = await sendWhatsAppMessageAndPersist({
    ...base,
    kind: 'template',
    templateName: template.name,
    templateLanguage: template.language || 'en_US',
    templateParams: params,
    messageParams: { body: params },
    templateRow: template,
    text: (template.body_text || '').replace(
      /\{\{(\d+)\}\}/g,
      (_, n) => params[Number(n) - 1] ?? ''
    ),
  });
  if (!templateResult.success && !templateResult.reachedMeta) {
    console.error(
      `[lead-webhook] Listing status notice failed for contact ${contactId}: ${templateResult.error}`
    );
    return 'failed';
  }
  return 'template';
}
