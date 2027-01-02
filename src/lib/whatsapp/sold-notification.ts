import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import {
  accountDefaultLanguage,
  resolveLanguage,
  pickTemplateForLanguage,
  isLanguageFallback,
  warnLanguageFallback,
} from '@/lib/whatsapp/template-language';

/** The contact fields this module reads. */
interface ContactLite {
  id: string;
  name: string | null;
  preferred_language?: string | null;
  classification?: string | null;
}
import { holdBuyerAlert } from '@/lib/buyer/held-alerts';
import { isAgentContact } from '@/lib/inventory/showcase-audience';
import { buyerAlertHold } from '@/lib/notifications/quiet-hours';
import { formatShareAmount } from '@/lib/share-message-builder';
import { decrypt } from '@/lib/whatsapp/encryption';
import { submitMessageTemplate } from '@/lib/whatsapp/meta-api';
import { buildMetaTemplatePayload } from '@/lib/whatsapp/template-components';
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize';
import { truncateParametersToBudget } from '@/lib/whatsapp/template-send-builder';
import {
  PROPERTY_STATUS_UPDATE_TEMPLATE_NAME,
  SOLD_UPDATE_TEMPLATE_NAME,
  buildPropertyStatusUpdateParams,
  buildPropertyStatusUpdateTemplatePayload,
  buildSoldUpdateTemplatePayload,
  buildSoldUpdateParams,
} from '@/lib/whatsapp/sold-update-template';
import {
  ENQUIRY_NOTICE_TEMPLATE_NAMES,
  pickEnquiryNoticeTemplate,
} from '@/lib/whatsapp/enquiry-notice-template';
import { enquiryNoticeSendParams } from '@/app/api/leads/email-webhook/unavailable-listing';
import {
  closedStatusPhrase,
  closedStatusWord,
  listingStatusLabel,
} from '@/lib/inventory/listing-status-label';
import type { MessageTemplate, Property } from '@/types';

export const SOLD_PRICE_BUTTON_PREFIX = 'sold_price:';
export const SOLD_SIMILAR_BUTTON_PREFIX = 'sold_similar:';

export const BUYER_VISIBLE_PROPERTY_STATUSES = [
  'Available',
  'Under Contract',
  'Sold',
  'Archived',
  'Off Market',
] as const;

export type BuyerVisiblePropertyStatus =
  (typeof BUYER_VISIBLE_PROPERTY_STATUSES)[number];

const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

export function buildSoldNotificationBody(
  title: string,
  listingType?: string | null
): string {
  return buildPropertyStatusNotificationBody(title, 'Sold', listingType);
}

const STATUS_DETAILS: Record<BuyerVisiblePropertyStatus, string> = {
  Available: 'This property is available again.',
  'Under Contract':
    'This property is now under contract. It may become available again if the transaction does not proceed.',
  Sold: 'This property is no longer available — it has been sold.',
  Archived: 'This listing has been archived and is no longer active.',
  'Off Market':
    'This property has been taken off the market and is not currently available.',
};

export function shouldNotifyBuyersOfPropertyStatus(
  previousStatus: string | null | undefined,
  nextStatus: unknown
): nextStatus is BuyerVisiblePropertyStatus {
  return (
    typeof nextStatus === 'string' &&
    nextStatus !== previousStatus &&
    BUYER_VISIBLE_PROPERTY_STATUSES.includes(
      nextStatus as BuyerVisiblePropertyStatus
    )
  );
}

/** What the status means, worded for a let listing when it closes. */
export function propertyStatusDetail(
  status: BuyerVisiblePropertyStatus,
  listingType?: string | null
): string {
  return status === 'Sold' && soldAsLet(listingType)
    ? `This property is no longer available — it has been ${closedStatusPhrase(listingType)}.`
    : STATUS_DETAILS[status];
}

/** A let listing that closes was rented or leased, never sold: its
 *  notice names that, and travels on the status template, whose words
 *  are parameters, since the sold template says "sold" in its body. */
export function soldAsLet(listingType: string | null | undefined): boolean {
  return closedStatusWord(listingType) !== 'Sold';
}

export function closedPriceButtonTitle(listingType?: string | null): string {
  return soldAsLet(listingType) ? 'Check final rent' : 'Check sold price';
}

export function buildPropertyStatusNotificationBody(
  title: string,
  status: BuyerVisiblePropertyStatus,
  listingType?: string | null
): string {
  return (
    `🔔 *Update on a property you showed interest in*\n\n` +
    `*${title}*\n\n` +
    `*New status:* ${listingStatusLabel(status, listingType)}\n` +
    propertyStatusDetail(status, listingType)
  );
}

export function buildSoldPriceReply(
  title: string,
  soldPrice: number | null | undefined,
  currency: string = 'INR',
  listingType?: string | null
): string {
  const formatted = formatShareAmount(soldPrice, currency);
  if (soldAsLet(listingType)) {
    return formatted
      ? `💰 *${title}* was ${closedStatusPhrase(listingType)} for *${formatted}* a month.`
      : `The final rent for *${title}* hasn't been disclosed — the rent is hidden.`;
  }
  if (!formatted) {
    return `The final sale price for *${title}* hasn't been disclosed — the price is hidden.`;
  }
  return `💰 *${title}* was sold for *${formatted}*.`;
}

/** Unions the interest sources into one contact-id list, dropping
 *  duplicates and the property's own owner. */
export function dedupeAudience(
  lists: string[][],
  excludeContactId?: string | null,
  closedEnquiries: ReadonlySet<string> = new Set()
): string[] {
  const seen = new Set<string>(closedEnquiries);
  const audience: string[] = [];
  for (const list of lists) {
    for (const id of list) {
      if (!id || id === excludeContactId || seen.has(id)) continue;
      seen.add(id);
      audience.push(id);
    }
  }
  return audience;
}

/** True when the contact messaged us within the 24h service window
 *  (same check as the radar sender). */
async function isSessionOpen(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  contactId: string
): Promise<boolean> {
  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .maybeSingle();
  if (!conv) return false;

  const since = new Date(Date.now() - SESSION_WINDOW_MS).toISOString();
  const { count } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv.id)
    .eq('sender_type', 'customer')
    .gte('created_at', since);
  return (count ?? 0) > 0;
}

function resolveTemplateBodyText(
  bodyTemplateText: string,
  params: string[]
): string {
  return bodyTemplateText.replace(/\{\{(\d+)\}\}/g, (match, numberStr) => {
    const idx = parseInt(numberStr) - 1;
    return idx >= 0 && idx < params.length ? params[idx] : match;
  });
}

async function closedEnquiryOnListing(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  propertyId: string,
  contactId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('listing_feedback')
    .select('contact_id')
    .eq('account_id', accountId)
    .eq('property_id', propertyId)
    .eq('contact_id', contactId)
    .eq('verdict', 'rejected')
    .eq('source', 'contact')
    .maybeSingle();
  return !!error || !!data;
}

export const HOLDING_STAGE_KEYWORDS = [
  'won',
  'registered',
  'brokerage',
  'negotiation',
  'token',
  'due diligence',
  'contract',
] as const;

async function dealsStillHoldListing(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  propertyId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('properties')
    .select(
      'id, won:deals(id), open:deals(id, stage:pipeline_stages!inner(name))'
    )
    .eq('account_id', accountId)
    .eq('id', propertyId)
    .eq('won.account_id', accountId)
    .eq('won.status', 'won')
    .limit(1, { referencedTable: 'won' })
    .eq('open.account_id', accountId)
    .eq('open.status', 'open')
    .not('open.stage.name', 'ilike', '*lost*')
    .or(
      HOLDING_STAGE_KEYWORDS.map((word) => `name.ilike."*${word}*"`).join(','),
      { referencedTable: 'open.stage' }
    )
    .limit(1, { referencedTable: 'open' })
    .maybeSingle();
  if (error || !data) return true;
  const row = data as { won: unknown[] | null; open: unknown[] | null };
  return (row.won ?? []).length > 0 || (row.open ?? []).length > 0;
}

async function listingStillHasStatus(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  propertyId: string,
  status: BuyerVisiblePropertyStatus
): Promise<boolean> {
  const { data, error } = await db
    .from('properties')
    .select('id')
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .eq('status', status)
    .is('moderation_hold_at', null)
    .maybeSingle();
  return !error && !!data;
}

export function usableStatusUpdateTemplate<
  T extends { status?: string | null; category?: string | null },
>(template: T): T | null {
  return template.status === 'APPROVED' &&
    (template.category ?? '').toUpperCase() === 'UTILITY'
    ? template
    : null;
}

export type StatusNoticeChoice<T> =
  { kind: 'status'; template: T } | { kind: 'enquiry'; template: T } | null;

/**
 * The template a closed-window status update goes out on: the approved
 * Utility status template when the account holds one, else — for every
 * status but Available, which the enquiry notice would misdescribe —
 * the approved Utility listing status notice, whose "no longer
 * available" and Close my enquiry button fit a listing that has left
 * the market. A Marketing row of either is never picked.
 */
export function pickStatusNoticeTemplate<
  T extends {
    name: string;
    status?: string | null;
    category?: string | null;
  },
>(
  statusRows: T[],
  enquiryRows: T[],
  status: BuyerVisiblePropertyStatus
): StatusNoticeChoice<T> {
  const statusTemplate =
    statusRows.find((row) => usableStatusUpdateTemplate(row) !== null) ?? null;
  if (statusTemplate) return { kind: 'status', template: statusTemplate };
  if (status === 'Available') return null;
  const enquiry = pickEnquiryNoticeTemplate(
    enquiryRows.filter((row) => usableStatusUpdateTemplate(row) !== null)
  );
  return enquiry ? { kind: 'enquiry', template: enquiry } : null;
}

/**
 * Returns the approved template for this status, or null when it is not
 * usable yet. When the account has no row for it, auto-submits the
 * predefined payload to Meta. Pending, rejected and draft rows are left
 * alone so a rejection never loops.
 */
async function ensureStatusUpdateTemplate(
  accountId: string,
  onSoldTemplate: boolean
): Promise<MessageTemplate | null> {
  const db = supabaseAdmin();
  const templateName = onSoldTemplate
    ? SOLD_UPDATE_TEMPLATE_NAME
    : PROPERTY_STATUS_UPDATE_TEMPLATE_NAME;

  const { data: rows } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', templateName)
    .order('last_submitted_at', { ascending: false, nullsFirst: false });

  if (rows && rows.length > 0) {
    return (
      (rows as unknown as MessageTemplate[]).find(
        (row) => usableStatusUpdateTemplate(row) !== null
      ) ?? null
    );
  }

  try {
    const { data: config } = await db
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle();
    if (
      !config?.waba_id ||
      !config.access_token ||
      config.integration_type === 'sandbox'
    ) {
      return null;
    }

    const { data: account } = await db
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle();
    if (!account?.owner_user_id) return null;

    const payload = onSoldTemplate
      ? buildSoldUpdateTemplatePayload()
      : buildPropertyStatusUpdateTemplatePayload();
    const meta = await submitMessageTemplate({
      wabaId: config.waba_id as string,
      accessToken: decrypt(config.access_token as string),
      payload: buildMetaTemplatePayload(payload),
    });

    await db.from('message_templates').insert({
      account_id: accountId,
      user_id: account.owner_user_id,
      name: payload.name,
      category: payload.category,
      language: payload.language,
      body_text: payload.body_text,
      footer_text: payload.footer_text ?? null,
      buttons: payload.buttons ?? null,
      sample_values: payload.sample_values ?? null,
      status: normalizeStatus(meta.status),
      meta_template_id: meta.id,
      submission_error: null,
      last_submitted_at: new Date().toISOString(),
    });

    console.log(
      `[property-status-notification] auto-submitted ${templateName} template for account ${accountId} (status ${meta.status})`
    );
  } catch (err) {
    console.error(
      '[property-status-notification] template auto-submit failed:',
      err
    );
  }
  // Freshly submitted templates are PENDING — usable on a later update.
  return null;
}

/**
 * Notifies every contact who showed interest in a property — or was sent
 * it over WhatsApp — when its buyer-visible lifecycle status changes.
 * Sold notices can reveal the sold price; every status can find similar
 * listings. Interest sources: the inventory
 * form's interested-contacts links (contacts.last_inquired_property_id),
 * showcase inquiries (contact_property_inquiries), and the WhatsApp
 * share ledger (property_shares).
 *
 * Template-first delivery: contacts may not have an open 24-hour service
 * window when a listing changes, so the applicable pre-approved template
 * is the default path. Its quick-reply payloads route taps exactly like
 * the free-form buttons. An open
 * window upgrades the send to the free-form interactive message. With
 * the window closed and no approved template, the contact is skipped —
 * and the template is auto-submitted for next time.
 */
export async function notifyBuyersOfPropertyStatus(
  accountId: string,
  propertyId: string,
  status: BuyerVisiblePropertyStatus,
  { onlyContactId }: { onlyContactId?: string } = {}
): Promise<{
  notified: number;
  viaTemplate: number;
  skipped: number;
  held: number;
  /** Sends that never reached Meta, or could not be attempted. */
  retryable: number;
  audience: number;
}> {
  const db = supabaseAdmin();

  const none = {
    notified: 0,
    viaTemplate: 0,
    skipped: 0,
    held: 0,
    retryable: 0,
    audience: 0,
  };

  const { data: property, error: propertyError } = await db
    .from('properties')
    .select(
      'id, title, owner_contact_id, status, listing_type, bedrooms, sublocality, city, location'
    )
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .eq('status', status)
    .is('moderation_hold_at', null)
    .maybeSingle();

  if (!property) return { ...none, retryable: propertyError ? 1 : 0 };

  const [interestedRes, inquiriesRes, sharesRes, rejectedRes] =
    await Promise.all([
      db
        .from('contacts')
        .select('id')
        .eq('account_id', accountId)
        .eq('last_inquired_property_id', propertyId),
      db
        .from('contact_property_inquiries')
        .select('contact_id')
        .eq('account_id', accountId)
        .eq('property_id', propertyId),
      db
        .from('property_shares')
        .select('contact_id')
        .eq('account_id', accountId)
        .eq('property_id', propertyId),
      db
        .from('listing_feedback')
        .select('contact_id')
        .eq('account_id', accountId)
        .eq('property_id', propertyId)
        .eq('verdict', 'rejected')
        .eq('source', 'contact'),
    ]);
  const lookupError =
    interestedRes.error ??
    inquiriesRes.error ??
    sharesRes.error ??
    rejectedRes.error;
  if (lookupError) {
    console.error(
      '[sold-notification] Audience could not be read; no update sent:',
      lookupError.message
    );
    return { ...none, retryable: 1 };
  }
  const closedEnquiries = new Set(
    ((rejectedRes.data ?? []) as { contact_id: string }[]).map(
      (r) => r.contact_id
    )
  );

  const everyone = dedupeAudience(
    [
      ((interestedRes.data ?? []) as { id: string }[]).map((r) => r.id),
      ((inquiriesRes.data ?? []) as { contact_id: string }[]).map(
        (r) => r.contact_id
      ),
      ((sharesRes.data ?? []) as { contact_id: string }[]).map(
        (r) => r.contact_id
      ),
    ],
    property.owner_contact_id as string | null,
    closedEnquiries
  );

  const audience = onlyContactId
    ? everyone.filter((id) => id === onlyContactId)
    : everyone;

  if (audience.length === 0) return none;

  const listingType = property.listing_type as string | null;
  const onSoldTemplate = status === 'Sold' && !soldAsLet(listingType);
  const statusTemplate = await ensureStatusUpdateTemplate(
    accountId,
    onSoldTemplate
  );
  const { data: enquiryRows } = statusTemplate
    ? { data: null }
    : await db
        .from('message_templates')
        .select('*')
        .eq('account_id', accountId)
        .in('name', ENQUIRY_NOTICE_TEMPLATE_NAMES)
        .order('last_submitted_at', { ascending: false, nullsFirst: false });
  const choice = pickStatusNoticeTemplate(
    statusTemplate ? [statusTemplate] : [],
    (enquiryRows ?? []) as MessageTemplate[],
    status
  );
  const template = choice?.template ?? null;
  const { data: account } =
    choice?.kind === 'enquiry'
      ? await db
          .from('accounts')
          .select('name')
          .eq('id', accountId)
          .maybeSingle()
      : { data: null };
  const brandName = (account as { name?: string | null } | null)?.name ?? null;

  const { data: contactRows } = await db
    .from('contacts')
    .select('id, name, preferred_language, classification')
    .eq('account_id', accountId)
    .in('id', audience);
  const contactById = new Map(
    ((contactRows ?? []) as ContactLite[]).map((c) => [c.id, c])
  );
  const nameById = new Map(
    ((contactRows ?? []) as ContactLite[]).map((c) => [c.id, c.name])
  );

  // Every language variant of the applicable template, plus the account
  // fallback — read once, then picked per recipient below. The audience
  // for one update spans owner, enquirers and everyone the listing was
  // shared with, who do not share a language.
  const { data: statusVariants } = template
    ? await db
        .from('message_templates')
        .select('*')
        .eq('account_id', accountId)
        .eq('name', template.name)
        .order('last_submitted_at', { ascending: false, nullsFirst: false })
    : { data: null };
  const accountLanguage = await accountDefaultLanguage(db, accountId);

  const title = (property.title as string) || 'Property';
  const body = buildPropertyStatusNotificationBody(title, status, listingType);
  const buttons =
    status === 'Sold'
      ? [
          {
            id: `${SOLD_PRICE_BUTTON_PREFIX}${propertyId}`,
            title: closedPriceButtonTitle(listingType),
          },
          {
            id: `${SOLD_SIMILAR_BUTTON_PREFIX}${propertyId}`,
            title: 'Find similar',
          },
        ]
      : [
          {
            id: `${SOLD_SIMILAR_BUTTON_PREFIX}${propertyId}`,
            title: 'Find similar',
          },
        ];

  let notified = 0;
  let viaTemplate = 0;
  let skipped = 0;
  let held = 0;
  let retryable = 0;
  const holdAt = await buyerAlertHold(accountId);

  for (const contactId of audience) {
    if (
      !(await listingStillHasStatus(db, accountId, propertyId, status)) ||
      (status === 'Available' &&
        (await dealsStillHoldListing(db, accountId, propertyId)))
    ) {
      console.warn(
        `[property-status-notification] ${propertyId} is no longer ${status}, or is hidden; remaining updates not sent`
      );
      break;
    }
    if (await closedEnquiryOnListing(db, accountId, propertyId, contactId)) {
      skipped++;
      continue;
    }
    const { deliverAt } = holdAt(new Date());
    if (deliverAt && !isAgentContact(contactById.get(contactId) ?? {})) {
      const kept = await holdBuyerAlert(
        db,
        {
          accountId,
          contactId,
          kind: 'listing_status',
          subjectId: propertyId,
          variant: status,
        },
        deliverAt
      );
      if (kept) held++;
      continue;
    }
    const open = await isSessionOpen(db, accountId, contactId);

    if (open) {
      const result = await sendWhatsAppMessageAndPersist({
        accountId,
        contactId,
        kind: 'interactive',
        interactiveType: 'buttons',
        interactiveBody: body,
        interactiveButtons: buttons,
        senderType: 'bot',
      });
      if (result.success) notified++;
      else if (!result.reachedMeta) retryable++;
      continue;
    }

    if (!template) {
      skipped++;
      continue;
    }

    const language = resolveLanguage(
      contactById.get(contactId)?.preferred_language,
      accountLanguage
    );
    const localised =
      pickTemplateForLanguage(
        ((statusVariants ?? []) as MessageTemplate[]).filter(
          (variant) => usableStatusUpdateTemplate(variant) !== null
        ),
        language
      ) ?? template;
    if (isLanguageFallback(localised, language)) {
      warnLanguageFallback(
        'property-status-notification',
        accountId,
        language,
        localised
      );
    }

    const bodyParams =
      choice?.kind === 'enquiry'
        ? enquiryNoticeSendParams(
            localised.name,
            nameById.get(contactId) ?? null,
            property as Property,
            brandName
          )
        : truncateParametersToBudget(
            localised.body_text,
            onSoldTemplate
              ? buildSoldUpdateParams(nameById.get(contactId) ?? null, title)
              : buildPropertyStatusUpdateParams(
                  nameById.get(contactId) ?? null,
                  title,
                  listingStatusLabel(status, listingType),
                  propertyStatusDetail(status, listingType)
                )
          );
    const result = await sendWhatsAppMessageAndPersist({
      accountId,
      contactId,
      kind: 'template',
      senderType: 'bot',
      templateName: localised.name,
      templateLanguage: localised.language || 'en_US',
      templateParams: bodyParams,
      messageParams: {
        body: bodyParams,
        // Quick-reply payloads route through the same handlers as the
        // free-form buttons. The enquiry notice's own buttons carry no
        // payload: their taps are read from the button text.
        ...(choice?.kind === 'enquiry'
          ? {}
          : {
              buttonParams: onSoldTemplate
                ? {
                    0: `${SOLD_PRICE_BUTTON_PREFIX}${propertyId}`,
                    1: `${SOLD_SIMILAR_BUTTON_PREFIX}${propertyId}`,
                  }
                : { 0: `${SOLD_SIMILAR_BUTTON_PREFIX}${propertyId}` },
            }),
      },
      templateRow: localised,
      text: resolveTemplateBodyText(localised.body_text, bodyParams),
    });
    if (result.success) {
      notified++;
      viaTemplate++;
    } else if (!result.reachedMeta) {
      retryable++;
    }
  }

  console.log(
    `[property-status-notification] property ${propertyId} → ${status}: notified ${notified}/${audience.length} ` +
      `(${viaTemplate} via template, ${skipped} skipped — window closed, template not approved yet; ${held} held for the sending hours)`
  );
  return {
    notified,
    viaTemplate,
    skipped,
    held,
    retryable,
    audience: audience.length,
  };
}

export function notifyBuyersOfSoldProperty(
  accountId: string,
  propertyId: string
) {
  return notifyBuyersOfPropertyStatus(accountId, propertyId, 'Sold');
}
