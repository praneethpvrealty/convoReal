// ============================================================
// Location reveal requests — the consent machinery behind the
// property location guard.
//
// A DIRECT request (no share attribution) goes straight to the
// listing side's queue, exactly like document requests.
//
// A request that arrived through a shared link (co-broker
// attribution via ?v=<contactId> / ?s=<shareId>) walks a consent
// chain instead: each intermediary between the seeker and the
// listing owner is asked on WhatsApp — with the seeker's identity
// MASKED — and only after the intermediary closest to the owner
// has consented does the request reach the owner's queue for the
// final approve/reject. The seeker's name and phone never reach
// the listing side in the clear, and no Engine contact is created
// for them: a co-broker's client must not be poachable through
// their own location request. Chains deeper than one hop are
// recorded in property_reshare_links (migration 176): a co-broker
// holding a forwarded link mints their OWN attributed link, and a
// request walks contact → parent → … until the hop whose parent
// is the listing side, then lands in the owner's queue.
//
// Rejection and owner rejection end the same way: the seeker is
// politely redirected to the person who shared them the property.
// An intermediary who does not answer is reminded halfway through
// their window (four daytime hours; the clock stops during the
// account's client quiet hours). When the window closes the request
// is not dropped: it lands in the listing side's queue marked as
// stalled, where the listing side can decide or ask again, and a late
// tap from the intermediary still counts.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { LISTING_HELD_CODE } from '@/lib/moderation/content-policy';
import {
  isListingHidden,
  ListingHiddenError,
} from '@/lib/moderation/listing-hold';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import {
  loadTemplateForContact,
  warnLanguageFallback,
} from '@/lib/whatsapp/template-language';
import { isReengagementError } from '@/lib/whatsapp/customer-window';
import { truncateParametersToBudget } from '@/lib/whatsapp/template-send-builder';
import {
  LISTING_ACCESS_TEMPLATE_NAME,
  LOCATION_REVEAL_TEMPLATE_NAME,
  buildLocationRevealParams,
} from '@/lib/whatsapp/location-reveal-template';
import {
  LOCATION_CONSENT_TEMPLATE_NAME,
  LOCATION_OWNER_DECISION_TEMPLATE_NAME,
  buildLocationConsentParams,
  buildLocationOwnerDecisionParams,
} from '@/lib/whatsapp/location-request-templates';
import {
  normalizePhoneWithCountryCode,
  phonesMatch,
} from '@/lib/whatsapp/phone-utils';
import { maskName, maskPhone } from '@/lib/inventory/location-guard';
import {
  mintShareGrantToken,
  SHARE_GRANT_TTL_MS,
} from '@/lib/inventory/share-grants';
import {
  isTeaserGated,
  teaserTitle,
} from '@/lib/inventory/showcase-visibility';
import { createNotification } from '@/lib/notifications/create';
import {
  ACCOUNT_QUIET_HOURS_COLUMNS,
  quietPeriodFromAccount,
  quietPeriodStatus,
} from '@/lib/notifications/quiet-hours';
import {
  consentSchedule,
  LEGACY_CONSENT_TIMEOUT_MS,
  SWEEP_ACT_LIMIT,
  SWEEP_SCAN_LIMIT,
} from '@/lib/inventory/consent-clock';
import { resolveChannels } from '@/lib/notifications/preferences';
import type { MessageTemplate, Property } from '@/types';
import { buildRevealTemplateFacts } from '@/lib/share-message-builder';

export const REVEAL_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;

export const CONSENT_APPROVE_PREFIX = 'locreq_approve:';
export const CONSENT_DECLINE_PREFIX = 'locreq_decline:';

const CLEARED_CONSENT_ASK = {
  pending_consent_contact_id: null,
  consent_requested_at: null,
  consent_remind_at: null,
  consent_reminded_at: null,
  consent_deadline_at: null,
};

export const OWNER_APPROVE_PREFIX = 'locreq_owner_approve:';
export const OWNER_REJECT_PREFIX = 'locreq_owner_reject:';

export interface LocationRequestRow {
  id: string;
  account_id: string;
  property_id: string;
  requester_name: string;
  requester_phone: string;
  status: string;
  via_share_id: string | null;
  via_contact_id: string | null;
  consent_chain: Array<{ contact_id: string; decision: string; at: string }>;
  pending_consent_contact_id: string | null;
  consent_requested_at: string | null;
  consent_remind_at?: string | null;
  consent_reminded_at?: string | null;
  consent_deadline_at?: string | null;
  share_token: string | null;
  share_token_expires_at?: string | null;
  approved_by?: string | null;
  contact_id?: string | null;
  /** What was asked for (migration 254). 'location' is every request
   *  minted before showcase gating existed. */
  scope?: 'location' | 'listing';
}

export function mintRevealToken(): { token: string; expiresAt: string } {
  const raw =
    crypto.randomUUID().replace(/-/g, '') +
    crypto.randomUUID().replace(/-/g, '');
  return {
    token: raw.substring(0, 48),
    expiresAt: new Date(Date.now() + REVEAL_TOKEN_TTL_MS).toISOString(),
  };
}

export function revealBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    'https://app.convoreal.com'
  ).replace(/\/+$/, '');
}

/** The diplomatic consent ask sent to an intermediary. Emphasises that
 *  the seeker's details stay private and that the SYSTEM delivers the
 *  reveal — the intermediary is never exposed as the sender, and the
 *  listing office never sees the client. */
export function buildConsentMessage(args: {
  coBrokerName: string;
  propertyTitle: string;
  requesterName: string;
  requesterPhone: string;
}): string {
  return (
    `🤝 Hi ${args.coBrokerName},\n\n` +
    `Someone you shared *${args.propertyTitle}* with — *${maskName(args.requesterName)}* (${maskPhone(args.requesterPhone)}) — ` +
    `has asked for the exact location and photos of the property.\n\n` +
    `Their contact details stay fully private: they are not shared with the listing office or anyone else, ` +
    `and if approved, ConvoReal sends them the details directly on your behalf — the message never comes from you personally.\n\n` +
    `Would you like to approve this request?`
  );
}

/** Sent to the seeker on rejection or timeout at ANY stage. */
export function buildSeekerRedirectMessage(propertyTitle: string): string {
  return (
    `Hi, thank you for your interest in *${propertyTitle}*.\n\n` +
    `You can speak with the person who shared you the property details — ` +
    `they will help you with more details so you can make an informed decision.`
  );
}

export interface RevealMessageArgs {
  requesterName: string;
  propertyTitle: string;
  revealLink: string;
  scope?: 'location' | 'listing';
  /** Non-sensitive listing facts. Exact address and map data remain
   *  behind the expiring, access-controlled reveal URL. */
  summary?: string | null;
}

export function buildRevealMessage(args: RevealMessageArgs): string {
  const summary = args.summary?.trim();
  if (args.scope === 'listing') {
    return [
      `🔓 *Access Approved — ${args.propertyTitle}*\n\n` +
        `Hi ${args.requesterName}, the owner has approved your request to view this listing.`,
      summary ? `📐 ${summary}` : null,
      `🏡 Open the secure link for full details, photos, address and map pin: ${args.revealLink}`,
      `🔒 The owner has asked that these details stay between us — please don't forward the link or the photos. ` +
        `Every photo carries your reference so we can honour that.\n\n` +
        `⏳ This link is valid for 7 days.`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return [
    `📍 *Exact Location — ${args.propertyTitle}*\n\n` +
      `Hi ${args.requesterName}, your location request was approved.`,
    summary ? `📐 ${summary}` : null,
    `🗺 Open the secure link for the address, map pin and full photos: ${args.revealLink}`,
    `⏳ This link is valid for 48 hours.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Heads-up to the intermediary when their client received the reveal. */
export function buildCoBrokerRevealNotice(propertyTitle: string): string {
  return (
    `✅ The location request for *${propertyTitle}* was approved — ` +
    `ConvoReal has sent the exact location and photos directly to the requester. ` +
    `Their details remain private.`
  );
}

export function parseConsentReply(
  replyId: string
): { requestId: string; decision: 'approve' | 'decline' } | null {
  if (replyId.startsWith(CONSENT_APPROVE_PREFIX)) {
    return {
      requestId: replyId.slice(CONSENT_APPROVE_PREFIX.length),
      decision: 'approve',
    };
  }
  if (replyId.startsWith(CONSENT_DECLINE_PREFIX)) {
    return {
      requestId: replyId.slice(CONSENT_DECLINE_PREFIX.length),
      decision: 'decline',
    };
  }
  return null;
}

/**
 * The title to use when writing to a SEEKER or an intermediary. A stored
 * title routinely carries the street or the project name, and every
 * message built from this one — the consent ask, the rejection redirect,
 * the reveal — reaches someone the listing side has not approved yet. A
 * teaser-gated listing therefore names itself by its stub.
 */
export async function propertyTitle(
  admin: SupabaseClient,
  accountId: string,
  propertyId: string
): Promise<string> {
  const { data } = await admin
    .from('properties')
    .select(
      'title, type, bedrooms, sublocality, city, state, showcase_visibility, moderation_hold_at'
    )
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data || isListingHidden(data)) return 'the property';
  const row = data as { title?: string; showcase_visibility?: string | null };
  if (isTeaserGated(row)) {
    return teaserTitle(
      data as {
        type?: string | null;
        bedrooms?: number | null;
        sublocality?: string | null;
        city?: string | null;
        state?: string | null;
      }
    );
  }
  return row.title || 'the property';
}

async function refuseHiddenListing(
  admin: SupabaseClient,
  request: LocationRequestRow
): Promise<void> {
  const { data, error } = await admin
    .from('properties')
    .select('moderation_hold_at')
    .eq('id', request.property_id)
    .eq('account_id', request.account_id)
    .maybeSingle();
  if (error) throw error;
  if (isListingHidden(data)) throw new ListingHiddenError();
}

async function sendToSeeker(
  accountId: string,
  requesterPhone: string,
  text: string,
  bypassBotPause = false
): Promise<{ success: boolean; error?: string }> {
  const phone = normalizePhoneWithCountryCode(requesterPhone);
  if (!phone) return { success: false, error: 'No reachable phone' };
  // Reaching the seeker needs a contact row, and the dispatcher creates
  // one when the phone is unknown — which is how the header's promise
  // that no Engine contact is created for a seeker was quietly broken.
  // It is created chain_only instead: addressable by this module,
  // invisible to the listing side's pipeline. A seeker who is already a
  // contact here is matched, not re-created, so nothing is downgraded.
  const res = await sendWhatsAppMessageAndPersist({
    accountId,
    toPhone: phone,
    kind: 'text',
    senderType: 'bot',
    text,
    createAsChainOnly: true,
    allowChainOnly: true,
    bypassBotPause,
  });
  if (!res.success) {
    console.error('[location-requests] Seeker send failed:', res.error);
  }
  return { success: res.success, error: res.error };
}

function resolveTemplateBodyText(bodyTemplateText: string, params: string[]) {
  return bodyTemplateText.replace(/\{\{(\d+)\}\}/g, (match, numberStr) => {
    const idx = parseInt(numberStr) - 1;
    return idx >= 0 && idx < params.length ? params[idx] : match;
  });
}

/**
 * Delivers the reveal to the seeker, template-first in spirit: the
 * free-form message goes out when the 24-hour window happens to be
 * open; a closed window (seekers request from the public showcase, so
 * it usually is) falls back to the pre-approved `location_reveal`
 * Utility template carrying the token as the URL button suffix.
 * Returns whether Meta accepted a send at all — the caller must not
 * mark the reveal as sent otherwise.
 */
/** How many distinct `{{n}}` placeholders a template body declares. */
export function templateParamCount(
  bodyText: string | null | undefined
): number {
  return new Set(
    [...(bodyText ?? '').matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])
  ).size;
}

async function loadRevealTemplate(
  admin: SupabaseClient,
  request: Pick<LocationRequestRow, 'account_id' | 'via_contact_id' | 'scope'>
) {
  const load = (name: string) =>
    loadTemplateForContact<MessageTemplate>(admin, {
      accountId: request.account_id,
      contactId: request.via_contact_id,
      names: [name],
    });
  if (request.scope === 'listing') {
    const listing = await load(LISTING_ACCESS_TEMPLATE_NAME);
    if (listing.template?.status === 'APPROVED') return listing;
  }
  return load(LOCATION_REVEAL_TEMPLATE_NAME);
}

async function sendRevealToSeeker(
  admin: SupabaseClient,
  request: Pick<
    LocationRequestRow,
    | 'account_id'
    | 'requester_name'
    | 'requester_phone'
    | 'via_contact_id'
    | 'scope'
  >,
  propertyTitle: string,
  shareLink: string,
  token: string,
  details: RevealDetails | null
): Promise<boolean> {
  const freeform = await sendToSeeker(
    request.account_id,
    request.requester_phone,
    buildRevealMessage({
      requesterName: request.requester_name,
      propertyTitle,
      revealLink: shareLink,
      scope: request.scope,
      summary: details?.specs ?? null,
    }),
    true
  );
  if (freeform.success) return true;
  if (!isReengagementError(freeform.error)) return false;

  // The reveal goes to the SEEKER. They reached us from the public
  // showcase and may have no contact row at all, in which case
  // loadTemplateForContact falls through to the account default —
  // which is the right answer for an unknown recipient of a
  // brokerage that writes in Tamil.
  const {
    template,
    language: revealLanguage,
    fellBack,
  } = await loadRevealTemplate(admin, request);
  if (fellBack) {
    warnLanguageFallback(
      'location-requests',
      request.account_id,
      revealLanguage,
      template
    );
  }
  if (template?.status !== 'APPROVED') {
    console.error(
      '[location-requests] Reveal undeliverable: window closed and no approved location_reveal template'
    );
    return false;
  }

  const phone = normalizePhoneWithCountryCode(request.requester_phone);
  if (!phone) return false;
  // The approved template on Meta's side decides how many params a
  // send may carry — a count mismatch is rejected outright. The stored
  // body_text mirrors that template, so the arity is read from it
  // rather than assumed: this code ships knowing four facts, while an
  // account whose template has not been edited yet still declares two,
  // and both must keep working.
  const declaredParams = templateParamCount(template.body_text);
  const params = buildLocationRevealParams(
    request.requester_name,
    propertyTitle,
    details?.specs
  ).slice(0, declaredParams);
  const bodyParams = truncateParametersToBudget(template.body_text, [
    ...params,
  ]);
  const buttonParams: Record<number, string> = {};
  (template.buttons ?? []).forEach((btn, idx) => {
    if (btn.type === 'URL' && btn.url.includes('{{1}}')) {
      buttonParams[idx] = token;
    }
  });
  const res = await sendWhatsAppMessageAndPersist({
    accountId: request.account_id,
    toPhone: phone,
    kind: 'template',
    senderType: 'bot',
    templateName: template.name,
    templateLanguage: template.language || 'en_US',
    templateParams: bodyParams,
    messageParams: {
      body: bodyParams,
      ...(Object.keys(buttonParams).length > 0 ? { buttonParams } : {}),
    },
    templateRow: template,
    text: resolveTemplateBodyText(template.body_text, bodyParams),
    createAsChainOnly: true,
    allowChainOnly: true,
    bypassBotPause: true,
  });
  if (!res.success) {
    console.error(
      '[location-requests] Reveal template send failed:',
      res.error
    );
  }
  return res.success;
}

type ConsentAskRequest = Pick<
  LocationRequestRow,
  'id' | 'account_id' | 'property_id' | 'requester_name' | 'requester_phone'
>;

/** Prefixed to a consent ask the intermediary has not answered yet. */
export function buildConsentReminderMessage(consentText: string): string {
  return `⏰ *Reminder* — this request is still waiting for your reply.\n\n${consentText}`;
}

/** Sent to an intermediary whose window closed without an answer.
 *  Free-form only: it goes out when their 24-hour window is open and
 *  is skipped otherwise, since the request itself has moved on and no
 *  approved template carries this notice. */
export function buildConsentStalledNotice(propertyTitle: string): string {
  return (
    `⌛ We did not hear back in time, so the location request for *${propertyTitle}* ` +
    `has been passed to the listing side to decide. The requester's details remain private. ` +
    `You can still tap Approve or Decline on the earlier message.`
  );
}

async function sendConsentAsk(
  admin: SupabaseClient,
  request: ConsentAskRequest,
  contactId: string,
  reminder: boolean
): Promise<boolean> {
  const { data: contact } = await admin
    .from('contacts')
    .select('id, name, phone')
    .eq('id', contactId)
    .eq('account_id', request.account_id)
    .maybeSingle();

  const phone = contact?.phone
    ? normalizePhoneWithCountryCode(contact.phone)
    : null;
  if (!contact || !phone) return false;

  const title = await propertyTitle(
    admin,
    request.account_id,
    request.property_id
  );

  const askText = buildConsentMessage({
    coBrokerName: contact.name || 'there',
    propertyTitle: title,
    requesterName: request.requester_name,
    requesterPhone: request.requester_phone,
  });
  const consentText = reminder ? buildConsentReminderMessage(askText) : askText;

  try {
    const interactive = await sendWhatsAppMessageAndPersist({
      accountId: request.account_id,
      contactId: contact.id,
      kind: 'interactive',
      senderType: 'bot',
      interactiveType: 'buttons',
      interactiveBody: consentText,
      interactiveButtons: [
        { id: `${CONSENT_APPROVE_PREFIX}${request.id}`, title: '✅ Approve' },
        { id: `${CONSENT_DECLINE_PREFIX}${request.id}`, title: '❌ Decline' },
      ],
      allowChainOnly: true,
    });
    if (interactive.success) return true;
    if (!isReengagementError(interactive.error)) {
      console.error(
        '[location-requests] Consent send failed:',
        interactive.error
      );
      return false;
    }

    const { template, language, fellBack } =
      await loadTemplateForContact<MessageTemplate>(admin, {
        accountId: request.account_id,
        contactId: contact.id,
        names: [LOCATION_CONSENT_TEMPLATE_NAME],
      });
    if (fellBack) {
      warnLanguageFallback(
        'location-consent',
        request.account_id,
        language,
        template
      );
    }
    if (!template || (template.status ?? '').toUpperCase() !== 'APPROVED') {
      console.error(
        '[location-requests] Consent undeliverable: window closed and no approved location_consent_request template'
      );
      return false;
    }

    const params = truncateParametersToBudget(
      template.body_text,
      buildLocationConsentParams(
        contact.name,
        title,
        `${maskName(request.requester_name)} (${maskPhone(request.requester_phone)})`
      )
    );
    const templateSend = await sendWhatsAppMessageAndPersist({
      accountId: request.account_id,
      contactId: contact.id,
      kind: 'template',
      senderType: 'bot',
      templateName: template.name,
      templateLanguage: template.language || 'en_US',
      templateParams: params,
      messageParams: {
        body: params,
        buttonParams: {
          0: `${CONSENT_APPROVE_PREFIX}${request.id}`,
          1: `${CONSENT_DECLINE_PREFIX}${request.id}`,
        },
      },
      templateRow: template,
      text: resolveTemplateBodyText(template.body_text, params),
      allowChainOnly: true,
    });
    if (!templateSend.success) {
      console.error(
        '[location-requests] Consent template send failed:',
        templateSend.error
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error('[location-requests] Consent send failed:', err);
    return false;
  }
}

async function clientQuietPeriod(admin: SupabaseClient, accountId: string) {
  const { data } = await admin
    .from('accounts')
    .select(ACCOUNT_QUIET_HOURS_COLUMNS)
    .eq('id', accountId)
    .maybeSingle();
  return quietPeriodFromAccount(data, 'client');
}

export async function consentScheduleFor(
  admin: SupabaseClient,
  accountId: string,
  askedAt: Date
) {
  return consentSchedule(askedAt, await clientQuietPeriod(admin, accountId));
}

/** Per-sweep memo: is it client quiet hours for this account now?
 *  A sweep leaves a due row alone while it is, and the first sweep
 *  after quiet hours end handles it. */
export function quietNowChecker(admin: SupabaseClient) {
  const memo = new Map<string, Promise<boolean>>();
  const now = new Date();
  return (accountId: string) => {
    let quiet = memo.get(accountId);
    if (!quiet) {
      quiet = clientQuietPeriod(admin, accountId).then(
        (period) => quietPeriodStatus(now, period).isQuiet
      );
      memo.set(accountId, quiet);
    }
    return quiet;
  };
}

/**
 * Asks the given intermediary contact for consent with interactive
 * Approve / Decline buttons, stamping the pending-hop fields and the
 * reminder and deadline times. Returns false when the contact has no
 * reachable phone (callers fall back to the owner queue rather than
 * stranding the request).
 */
export async function requestConsentFromContact(
  admin: SupabaseClient,
  request: ConsentAskRequest,
  contactId: string
): Promise<boolean> {
  if (!(await sendConsentAsk(admin, request, contactId, false))) return false;

  const askedAt = new Date();
  const { remindAt, deadlineAt } = await consentScheduleFor(
    admin,
    request.account_id,
    askedAt
  );
  await admin
    .from('property_location_requests')
    .update({
      pending_consent_contact_id: contactId,
      consent_requested_at: askedAt.toISOString(),
      consent_remind_at: remindAt.toISOString(),
      consent_reminded_at: null,
      consent_deadline_at: deadlineAt.toISOString(),
    })
    .eq('id', request.id);

  return true;
}

/** The Engine contact card mirroring the listing-side user's own
 *  WhatsApp (matched by profile email) — the channel owner pings and
 *  their button replies arrive on. */
/**
 * The WhatsApp number the listing side's Approve/Reject ping goes to.
 *
 * Matching the staff profile to a `contacts` row by email is the
 * preferred path — it threads the ping into an existing chat. But it is
 * a coincidence, not a guarantee: a brokerage has no reason to keep a
 * contact card for its own owner, and when there is none this returned
 * null and the ping was skipped ENTIRELY AND SILENTLY. The account
 * holder then had no way to approve from WhatsApp at all, which is the
 * whole point of the ping. Verified on a live account: the owner's
 * profile carried a phone, no contact matched their email, and no ping
 * was ever sent.
 *
 * So the profile's own phone is the fallback. `contactId` is null in
 * that case and the dispatcher resolves (or creates) the contact from
 * the number, exactly as it does for any other outbound send.
 *
 * Null for somebody who is not a member of the account (ACC-037).
 */
export async function resolveOwnerWhatsAppContact(
  admin: SupabaseClient,
  accountId: string,
  targetUserId: string
): Promise<{ contactId: string | null; phone: string } | null> {
  const { data: agentProfile } = await admin
    .from('profiles')
    .select('email, phone')
    .eq('user_id', targetUserId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!agentProfile) return null;

  if (agentProfile.email) {
    const { data: agentContact } = await admin
      .from('contacts')
      .select('id, phone')
      .eq('account_id', accountId)
      .eq('email', agentProfile.email)
      .maybeSingle();
    if (agentContact?.phone) {
      return { contactId: agentContact.id, phone: agentContact.phone };
    }
  }

  const profilePhone = normalizePhoneWithCountryCode(agentProfile.phone || '');
  if (!profilePhone) return null;

  const { data: byPhone } = await admin
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('phone', profilePhone)
    .maybeSingle();

  return { contactId: byPhone?.id ?? null, phone: profilePhone };
}

export async function resolveOwnerUserId(
  admin: SupabaseClient,
  request: Pick<LocationRequestRow, 'account_id' | 'property_id'>
): Promise<string | null> {
  const { data: property } = await admin
    .from('properties')
    .select('user_id')
    .eq('id', request.property_id)
    .eq('account_id', request.account_id)
    .maybeSingle();
  if (property?.user_id) return property.user_id as string;

  const { data: account } = await admin
    .from('accounts')
    .select('owner_user_id')
    .eq('id', request.account_id)
    .maybeSingle();
  return (account?.owner_user_id as string | undefined) ?? null;
}

/** Notifies the listing side that a request awaits their decision:
 *  in-app bell + mobile push through the notification system, plus a
 *  WhatsApp ping with Approve/Reject buttons so the owner can decide
 *  without opening the dashboard. Channels follow the account's
 *  Settings → Notifications preferences for `location_request`. */
export async function notifyOwnerQueue(
  admin: SupabaseClient,
  request: Pick<
    LocationRequestRow,
    | 'id'
    | 'account_id'
    | 'property_id'
    | 'requester_name'
    | 'requester_phone'
    | 'via_contact_id'
    | 'scope'
  >,
  opts: {
    stalledContactName?: string | null;
    lateConsentName?: string | null;
  } = {}
): Promise<void> {
  const { data: property } = await admin
    .from('properties')
    .select('id, title, property_code, user_id')
    .eq('id', request.property_id)
    .eq('account_id', request.account_id)
    .maybeSingle();
  if (!property) return;

  const { data: account } = await admin
    .from('accounts')
    .select('owner_user_id')
    .eq('id', request.account_id)
    .maybeSingle();
  const targetUserId = property.user_id || account?.owner_user_id || null;
  if (!targetUserId) return;

  // Attributed requests keep the seeker masked from the listing side.
  const attributed = Boolean(request.via_contact_id);
  const fromLine = attributed
    ? `From: ${maskName(request.requester_name)} · ${maskPhone(request.requester_phone)} (via a co-broker share — identity protected)`
    : `From: ${request.requester_name} · ${request.requester_phone}`;
  const propertyLine = `${property.title}${property.property_code ? ` (${property.property_code})` : ''}`;
  const listingScope = request.scope === 'listing';
  const stalledLine = opts.stalledContactName
    ? `${opts.stalledContactName} did not answer the consent ask in time — the decision is yours, or ask them again from the dashboard.`
    : opts.lateConsentName
      ? `${opts.lateConsentName} has now consented, after their window closed.`
      : null;
  const headline = opts.stalledContactName
    ? `⏳ ${opts.stalledContactName} didn't reply — your call`
    : opts.lateConsentName
      ? `✅ ${opts.lateConsentName} consented — your call`
      : listingScope
        ? '🔓 Listing access request'
        : '📍 Location reveal request';

  const channels = await resolveChannels(
    request.account_id,
    'location_request'
  );

  await createNotification({
    accountId: request.account_id,
    userId: targetUserId,
    type: 'location_request',
    title: headline,
    body: stalledLine
      ? `${propertyLine} — ${fromLine}. ${stalledLine}`
      : `${propertyLine} — ${fromLine}`,
    entityType: 'property',
    entityId: property.id,
    link: `/inventory?propertyId=${property.property_code || property.id}`,
    channels: { inApp: channels.inApp, push: channels.push, whatsapp: false },
  });

  if (!channels.whatsapp) return;

  try {
    const agent = await resolveOwnerWhatsAppContact(
      admin,
      request.account_id,
      targetUserId
    );
    if (!agent) return;

    const interactiveBody =
      `${listingScope ? '🔓 *New Listing Access Request*' : '📍 *New Location Reveal Request*'}\n` +
      `Property: ${propertyLine}\n` +
      `${fromLine}\n\n` +
      (stalledLine ? `${stalledLine}\n\n` : '') +
      (listingScope
        ? `Approve to open the full listing page for this requester on WhatsApp — their link expires in 7 days, ` +
          `is revocable, and every photo they see is watermarked to them. Reject to redirect them `
        : `Approve to send the exact location to the requester via WhatsApp, or reject to redirect them `) +
      `to the person who shared them the property. ` +
      `Also available on your dashboard.`;
    const interactive = await sendWhatsAppMessageAndPersist({
      accountId: request.account_id,
      userId: targetUserId,
      ...(agent.contactId
        ? { contactId: agent.contactId }
        : { toPhone: agent.phone }),
      kind: 'interactive',
      senderType: 'bot',
      interactiveType: 'buttons',
      interactiveBody,
      interactiveButtons: [
        { id: `${OWNER_APPROVE_PREFIX}${request.id}`, title: '✅ Approve' },
        { id: `${OWNER_REJECT_PREFIX}${request.id}`, title: '❌ Reject' },
      ],
    });
    if (interactive.success) return;
    if (!isReengagementError(interactive.error)) {
      console.error(
        '[location-requests] Owner notify failed:',
        interactive.error
      );
      return;
    }

    const { template, language, fellBack } =
      await loadTemplateForContact<MessageTemplate>(admin, {
        accountId: request.account_id,
        contactId: agent.contactId,
        names: [LOCATION_OWNER_DECISION_TEMPLATE_NAME],
      });
    if (fellBack) {
      warnLanguageFallback(
        'location-owner-decision',
        request.account_id,
        language,
        template
      );
    }
    if (!template || (template.status ?? '').toUpperCase() !== 'APPROVED') {
      console.error(
        '[location-requests] Owner notification undeliverable: window closed and no approved location_owner_decision template'
      );
      return;
    }

    const params = truncateParametersToBudget(
      template.body_text,
      buildLocationOwnerDecisionParams({
        scope: request.scope,
        property: propertyLine,
        requester: attributed
          ? `${maskName(request.requester_name)} · ${maskPhone(request.requester_phone)}`
          : `${request.requester_name} · ${request.requester_phone}`,
      })
    );
    const templateSend = await sendWhatsAppMessageAndPersist({
      accountId: request.account_id,
      userId: targetUserId,
      ...(agent.contactId
        ? { contactId: agent.contactId }
        : { toPhone: agent.phone }),
      kind: 'template',
      senderType: 'bot',
      templateName: template.name,
      templateLanguage: template.language || 'en_US',
      templateParams: params,
      messageParams: {
        body: params,
        buttonParams: {
          0: `${OWNER_APPROVE_PREFIX}${request.id}`,
          1: `${OWNER_REJECT_PREFIX}${request.id}`,
        },
      },
      templateRow: template,
      text: resolveTemplateBodyText(template.body_text, params),
    });
    if (!templateSend.success) {
      console.error(
        '[location-requests] Owner decision template send failed:',
        templateSend.error
      );
    }
  } catch (err) {
    console.error('[location-requests] Owner notify failed:', err);
  }
}

export function parseOwnerReply(
  replyId: string
): { requestId: string; decision: 'approve' | 'reject' } | null {
  if (replyId.startsWith(OWNER_APPROVE_PREFIX)) {
    return {
      requestId: replyId.slice(OWNER_APPROVE_PREFIX.length),
      decision: 'approve',
    };
  }
  if (replyId.startsWith(OWNER_REJECT_PREFIX)) {
    return {
      requestId: replyId.slice(OWNER_REJECT_PREFIX.length),
      decision: 'reject',
    };
  }
  return null;
}

/**
 * Handles the listing side's Approve/Reject button reply from the
 * owner-queue WhatsApp ping. Returns true when the reply targeted an
 * owner decision and is fully handled. Only the resolved listing-side
 * contact may decide — a forwarded button tapped by anyone else is
 * ignored, and a request no longer sitting in the owner queue
 * (already decided, or back with an intermediary) is left untouched.
 */
export async function handleOwnerLocationReply(args: {
  admin: SupabaseClient;
  accountId: string;
  replyId: string;
  senderPhone: string;
}): Promise<boolean> {
  const parsed = parseOwnerReply(args.replyId);
  if (!parsed) return false;

  const { data } = await args.admin
    .from('property_location_requests')
    .select('*')
    .eq('id', parsed.requestId)
    .eq('account_id', args.accountId)
    .maybeSingle();
  const request = data as LocationRequestRow | null;
  if (!request) return true;
  if (request.status !== 'pending' || request.pending_consent_contact_id)
    return true;

  const targetUserId = await resolveOwnerUserId(args.admin, request);
  if (!targetUserId) return true;
  const agent = await resolveOwnerWhatsAppContact(
    args.admin,
    args.accountId,
    targetUserId
  );
  if (!agent || !phonesMatch(agent.phone, args.senderPhone)) return true;

  const title = await propertyTitle(
    args.admin,
    request.account_id,
    request.property_id
  );

  let ackText: string;
  if (parsed.decision === 'approve') {
    try {
      const { revealDelivered } = await approveRequestAndSendReveal(
        args.admin,
        request,
        targetUserId
      );
      ackText = revealDelivered
        ? `✅ Approved — ConvoReal has sent the exact location for *${title}* to the requester on WhatsApp.`
        : `✅ Approved — but the reveal for *${title}* could not be delivered on WhatsApp. Open the property in your dashboard to copy the reveal link.`;
    } catch (err) {
      if (!(err instanceof ListingHiddenError)) throw err;
      ackText = `🛑 Not approved — ${err.message}`;
    }
  } else {
    await closeRequestWithRedirect(args.admin, request, 'rejected');
    ackText = `👍 Noted — the request for *${title}* was rejected. The requester has been redirected to the person who shared them the property.`;
  }

  try {
    await sendWhatsAppMessageAndPersist({
      accountId: request.account_id,
      userId: targetUserId,
      ...(agent.contactId
        ? { contactId: agent.contactId }
        : { toPhone: agent.phone }),
      kind: 'text',
      senderType: 'bot',
      text: ackText,
    });
  } catch (err) {
    console.error('[location-requests] Owner ack failed:', err);
  }
  return true;
}

/**
 * Mints the share grant that opens a teaser-gated page for an approved
 * listing-scope request. Returns null when the grant could not be
 * written — the caller still approves the request, and the reveal page
 * reports the link as expired rather than showing a listing it has no
 * key for.
 */
async function mintListingGrant(
  admin: SupabaseClient,
  request: LocationRequestRow,
  approvedByUserId: string | null
): Promise<{ id: string; token: string } | null> {
  const { token, expiresAt } = mintShareGrantToken(SHARE_GRANT_TTL_MS);
  const { data, error } = await admin
    .from('property_share_grants')
    .insert({
      account_id: request.account_id,
      property_id: request.property_id,
      contact_id: request.contact_id ?? null,
      created_by: approvedByUserId,
      token,
      reveal_listing: true,
      // Approving a listing request grants the WHOLE file — page,
      // address, map pin and the guarded photos.
      //
      // An earlier cut granted only the page and left the address
      // behind its own separate request, on the reasoning that the two
      // guards should compose. Delivery proved that wrong: outside the
      // 24-hour window the reveal goes out on the approved
      // `location_reveal` template, whose fixed copy promises "the
      // address, map pin and full photos". A template's wording cannot
      // be re-cut without a new name and a fresh category roll
      // (AGENTS.md §2.7), so the choice was to make the promise true or
      // to send one the recipient would find false. It is now true.
      //
      // This is also the plainer bargain: the owner approved this
      // person, so this person sees the property.
      reveal_location: true,
      reveal_private_images: true,
      expires_at: expiresAt,
    })
    .select('id')
    .single();

  if (error?.code === LISTING_HELD_CODE) throw new ListingHiddenError();
  if (error || !data) {
    console.error('[location-requests] Listing grant mint failed:', error);
    return null;
  }
  return { id: data.id as string, token };
}

/**
 * Non-sensitive listing facts carried beside an approved reveal link.
 * Exact address and map data stay behind the expiring token.
 */
interface RevealDetails {
  specs: string;
}

/**
 * The safe property summary that travels beside an approved reveal.
 */
async function loadRevealDetails(
  admin: SupabaseClient,
  accountId: string,
  propertyId: string
): Promise<RevealDetails | null> {
  const { data, error } = await admin
    .from('properties')
    .select('*')
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error || !data) {
    if (error) {
      console.error('[location-requests] Reveal details load failed:', error);
    }
    return null;
  }
  const property = data as unknown as Property;
  const { specs } = buildRevealTemplateFacts({ property });
  return { specs };
}

async function deliverReveal(
  admin: SupabaseClient,
  request: LocationRequestRow,
  shareLink: string,
  token: string
): Promise<{ title: string; revealDelivered: boolean }> {
  const title = await propertyTitle(
    admin,
    request.account_id,
    request.property_id
  );
  const details = await loadRevealDetails(
    admin,
    request.account_id,
    request.property_id
  );
  const revealDelivered = await sendRevealToSeeker(
    admin,
    request,
    title,
    shareLink,
    token,
    details
  );
  if (revealDelivered) {
    await admin
      .from('property_location_requests')
      .update({ share_sent_at: new Date().toISOString() })
      .eq('id', request.id);
  }
  return { title, revealDelivered };
}

/**
 * Sends an approved request's reveal again — for one that never reached
 * the seeker, or a seeker who lost it. A location link that is still
 * valid is sent as it is, so a link already delivered keeps working;
 * an expired one, or a listing approval, is re-approved with a fresh
 * token under the original approver.
 */
export async function resendReveal(
  admin: SupabaseClient,
  request: LocationRequestRow,
  resentByUserId: string | null
): Promise<{ shareLink: string; revealDelivered: boolean }> {
  await refuseHiddenListing(admin, request);
  const expiresAt = request.share_token_expires_at
    ? new Date(request.share_token_expires_at).getTime()
    : 0;
  if (
    request.scope !== 'listing' &&
    request.share_token &&
    expiresAt > Date.now()
  ) {
    const shareLink = `${revealBaseUrl()}/reveal/${request.share_token}`;
    const { revealDelivered } = await deliverReveal(
      admin,
      request,
      shareLink,
      request.share_token
    );
    return { shareLink, revealDelivered };
  }
  return approveRequestAndSendReveal(
    admin,
    request,
    request.approved_by ?? resentByUserId,
    { resend: true }
  );
}

/**
 * Mints the token, stamps the row approved, sends the reveal link to
 * the seeker and — for attributed requests — the private heads-up to
 * the intermediary. Used by both the owner PATCH route and (through
 * the owner queue) never by consent replies directly: intermediary
 * consent forwards to the owner queue, it does not reveal.
 */
export async function approveRequestAndSendReveal(
  admin: SupabaseClient,
  request: LocationRequestRow,
  approvedByUserId: string | null,
  options: { resend?: boolean } = {}
): Promise<{ shareLink: string; revealDelivered: boolean }> {
  await refuseHiddenListing(admin, request);
  // A listing-scope approval opens the teaser-gated page, and the grant
  // it mints carries the address and guarded photos with it — see
  // mintListingGrant for why that is one decision and not two.
  const grant =
    request.scope === 'listing'
      ? await mintListingGrant(admin, request, approvedByUserId)
      : null;

  // The link the seeker receives always points at /reveal/<token>,
  // because that is where the approved `location_reveal` template's URL
  // button goes and a template's category is unfixable once approved
  // (AGENTS.md §2.7). But WHICH token differs, and deliberately so.
  //
  // A listing approval sends the GRANT token and leaves share_token
  // NULL. Older code — a not-yet-deployed instance, or a rollback —
  // resolves /reveal/ by share_token alone and knows nothing of scope,
  // so handed a reveal token it would serve its address card for a
  // listing that was never approved for an address. Sending a token it
  // cannot resolve makes that path fail closed: it renders "invalid"
  // instead of disclosing a location. Verified against production
  // during end-to-end testing, where the old page did exactly that.
  const listingToken = grant?.token ?? null;
  const { token: revealToken, expiresAt } = mintRevealToken();
  const token = listingToken ?? revealToken;
  const shareLink = `${revealBaseUrl()}/reveal/${token}`;

  await admin
    .from('property_location_requests')
    .update({
      status: 'approved',
      share_token: listingToken ? null : revealToken,
      share_token_expires_at: listingToken ? null : expiresAt,
      granted_share_id: grant?.id ?? null,
      share_sent_at: null,
      ...(options.resend
        ? {}
        : {
            approved_by: approvedByUserId,
            approved_at: new Date().toISOString(),
          }),
      ...CLEARED_CONSENT_ASK,
    })
    .eq('id', request.id);

  const { title, revealDelivered } = await deliverReveal(
    admin,
    request,
    shareLink,
    token
  );

  if (request.via_contact_id && !options.resend) {
    try {
      await sendWhatsAppMessageAndPersist({
        accountId: request.account_id,
        contactId: request.via_contact_id,
        kind: 'text',
        senderType: 'bot',
        text: buildCoBrokerRevealNotice(title),
        allowChainOnly: true,
      });
    } catch (err) {
      console.error('[location-requests] Co-broker notice failed:', err);
    }
  }

  return { shareLink, revealDelivered };
}

/** Ends the request (rejected/expired) and redirects the seeker. */
export async function closeRequestWithRedirect(
  admin: SupabaseClient,
  request: Pick<
    LocationRequestRow,
    'id' | 'account_id' | 'property_id' | 'requester_phone'
  >,
  status: 'rejected' | 'expired'
): Promise<void> {
  await admin
    .from('property_location_requests')
    .update({
      status,
      ...CLEARED_CONSENT_ASK,
    })
    .eq('id', request.id);

  const title = await propertyTitle(
    admin,
    request.account_id,
    request.property_id
  );
  await sendToSeeker(
    request.account_id,
    request.requester_phone,
    buildSeekerRedirectMessage(title)
  );
}

/**
 * Handles an inbound interactive button reply that targets a consent
 * ask. Returns true when the reply was a consent decision and is fully
 * handled (the caller must stop normal chatbot processing).
 */
export async function handleLocationConsentReply(args: {
  admin: SupabaseClient;
  accountId: string;
  replyId: string;
  senderPhone: string;
}): Promise<boolean> {
  const parsed = parseConsentReply(args.replyId);
  if (!parsed) return false;

  const { data } = await args.admin
    .from('property_location_requests')
    .select('*')
    .eq('id', parsed.requestId)
    .eq('account_id', args.accountId)
    .maybeSingle();
  const request = data as LocationRequestRow | null;
  if (!request || request.status !== 'pending') return true;
  // A request whose ask timed out waits in the listing side's queue;
  // the intermediary who missed the window may still answer it late.
  const lateContactId = request.pending_consent_contact_id
    ? null
    : stalledConsentContactId(request);
  const answeringContactId =
    request.pending_consent_contact_id ?? lateContactId;
  if (!answeringContactId) return true;

  // Only the intermediary the ask was sent to may answer it — a
  // forwarded consent message tapped by someone else is not consent.
  const { data: pendingContact } = await args.admin
    .from('contacts')
    .select('id, phone')
    .eq('id', answeringContactId)
    .eq('account_id', args.accountId)
    .maybeSingle();
  if (
    !pendingContact?.phone ||
    !phonesMatch(pendingContact.phone, args.senderPhone)
  ) {
    return true;
  }

  const chain = Array.isArray(request.consent_chain)
    ? request.consent_chain
    : [];
  const hop = {
    contact_id: answeringContactId,
    decision: parsed.decision === 'approve' ? 'approved' : 'declined',
    at: new Date().toISOString(),
  };

  if (parsed.decision === 'decline') {
    await args.admin
      .from('property_location_requests')
      .update({ consent_chain: [...chain, hop] })
      .eq('id', request.id);
    await closeRequestWithRedirect(args.admin, request, 'rejected');
    await ackConsentContact(
      args.admin,
      request,
      answeringContactId,
      'declined'
    );
    return true;
  }

  if (lateContactId) {
    await args.admin
      .from('property_location_requests')
      .update({ consent_chain: [...chain, hop] })
      .eq('id', request.id);
    const { data: lateContact } = await args.admin
      .from('contacts')
      .select('name')
      .eq('id', lateContactId)
      .eq('account_id', args.accountId)
      .maybeSingle();
    await notifyOwnerQueue(args.admin, request, {
      lateConsentName: lateContact?.name || 'The co-broker',
    });
    await ackConsentContact(
      args.admin,
      request,
      lateContactId,
      'approved',
      'owner'
    );
    return true;
  }

  // Approved: walk one level up the recorded sharing chain. When there
  // is no further intermediary — the hop next to the listing side — the
  // request lands in the owner's queue for the final decision.
  const nextChain = [...chain, hop];
  const nextIntermediary = await resolveNextIntermediary(
    args.admin,
    request,
    answeringContactId,
    nextChain
  );

  await args.admin
    .from('property_location_requests')
    .update({
      consent_chain: nextChain,
      ...CLEARED_CONSENT_ASK,
    })
    .eq('id', request.id);

  if (nextIntermediary) {
    const asked = await requestConsentFromContact(
      args.admin,
      request,
      nextIntermediary
    );
    if (asked) {
      await ackConsentContact(
        args.admin,
        request,
        answeringContactId,
        'approved',
        'intermediary'
      );
      return true;
    }
    // Unreachable next hop: fail open to the owner queue rather than
    // stranding the request.
  }

  await notifyOwnerQueue(args.admin, request);
  await ackConsentContact(
    args.admin,
    request,
    answeringContactId,
    'approved',
    'owner'
  );
  return true;
}

/** Depth cap for chain walking — a backstop against pathological or
 *  cyclic reshare data, far above any real co-broking chain. */
const MAX_CONSENT_HOPS = 5;

/**
 * The next intermediary above `contactId` in the property's recorded
 * sharing chain (property_reshare_links), or null when the contact was
 * shared to directly by the listing side, the chain is exhausted, or
 * the parent already appears in the consent chain (cycle guard).
 */
export async function resolveNextIntermediary(
  admin: SupabaseClient,
  request: Pick<LocationRequestRow, 'account_id' | 'property_id'>,
  contactId: string,
  consentChain: Array<{ contact_id: string }>
): Promise<string | null> {
  if (new Set(consentChain.map((h) => h.contact_id)).size >= MAX_CONSENT_HOPS)
    return null;

  const { data: reshare } = await admin
    .from('property_reshare_links')
    .select('parent_contact_id')
    .eq('account_id', request.account_id)
    .eq('property_id', request.property_id)
    .eq('contact_id', contactId)
    .maybeSingle();

  const parentId = reshare?.parent_contact_id ?? null;
  if (!parentId) return null;
  if (consentChain.some((h) => h.contact_id === parentId)) return null;

  const { data: parent } = await admin
    .from('contacts')
    .select('id')
    .eq('id', parentId)
    .eq('account_id', request.account_id)
    .maybeSingle();
  return parent?.id ?? null;
}

async function ackConsentContact(
  admin: SupabaseClient,
  request: LocationRequestRow,
  contactId: string,
  decision: 'approved' | 'declined',
  forwardedTo: 'owner' | 'intermediary' = 'owner'
): Promise<void> {
  const title = await propertyTitle(
    admin,
    request.account_id,
    request.property_id
  );
  const text =
    decision === 'approved'
      ? forwardedTo === 'intermediary'
        ? `👍 Noted — the request for *${title}* has been forwarded to the agent who shared the property with you for their consent. The requester's details remain private.`
        : `👍 Noted — the request for *${title}* has been forwarded to the listing side for final approval. The requester's details remain private.`
      : `👍 Noted — the request for *${title}* has been declined. The requester has been advised to reach out to you for more details.`;
  try {
    await sendWhatsAppMessageAndPersist({
      accountId: request.account_id,
      contactId,
      kind: 'text',
      senderType: 'bot',
      text,
      allowChainOnly: true,
    });
  } catch (err) {
    console.error('[location-requests] Consent ack failed:', err);
  }
}

/**
 * The intermediary whose consent ask timed out, when that timeout is
 * what left the request in the listing side's queue: the request is
 * pending, no ask is open, and the last hop is a timeout.
 */
export function stalledConsentContactId(
  row: Pick<
    LocationRequestRow,
    'status' | 'pending_consent_contact_id' | 'consent_chain'
  >
): string | null {
  if (row.status !== 'pending' || row.pending_consent_contact_id) return null;
  const chain = Array.isArray(row.consent_chain) ? row.consent_chain : [];
  const last = chain[chain.length - 1];
  return last?.decision === 'timed_out' ? last.contact_id : null;
}

const SWEEP_COLUMNS =
  'id, account_id, property_id, requester_name, requester_phone, status, via_contact_id, scope, consent_chain, pending_consent_contact_id, consent_requested_at, consent_remind_at, consent_reminded_at, consent_deadline_at';

/**
 * Reminds intermediaries halfway through their consent window. Each
 * ask is reminded at most once: the reminder is claimed before it is
 * sent, so overlapping sweeps cannot both send it.
 */
export async function sweepConsentReminders(
  admin: SupabaseClient
): Promise<number> {
  const now = new Date().toISOString();
  const { data } = await admin
    .from('property_location_requests')
    .select(SWEEP_COLUMNS)
    .eq('status', 'pending')
    .not('pending_consent_contact_id', 'is', null)
    .is('consent_reminded_at', null)
    .lt('consent_remind_at', now)
    .limit(SWEEP_SCAN_LIMIT);

  const isQuietNow = quietNowChecker(admin);
  let reminded = 0;
  let acted = 0;
  for (const row of (data || []) as LocationRequestRow[]) {
    if (acted >= SWEEP_ACT_LIMIT) break;
    if (row.consent_deadline_at && row.consent_deadline_at <= now) continue;
    if (await isQuietNow(row.account_id)) continue;
    const { data: claimed } = await admin
      .from('property_location_requests')
      .update({ consent_reminded_at: now })
      .eq('id', row.id)
      .eq('status', 'pending')
      .eq('pending_consent_contact_id', row.pending_consent_contact_id!)
      .eq('consent_requested_at', row.consent_requested_at!)
      .is('consent_reminded_at', null)
      .select('id');
    if (!claimed || claimed.length === 0) continue;
    acted += 1;
    if (
      await sendConsentAsk(admin, row, row.pending_consent_contact_id!, true)
    ) {
      reminded += 1;
    }
  }
  return reminded;
}

async function loadExpiredConsentAsks(
  admin: SupabaseClient
): Promise<LocationRequestRow[]> {
  const now = new Date().toISOString();
  const legacyCutoff = new Date(
    Date.now() - LEGACY_CONSENT_TIMEOUT_MS
  ).toISOString();
  const [scheduled, legacy] = await Promise.all([
    admin
      .from('property_location_requests')
      .select(SWEEP_COLUMNS)
      .eq('status', 'pending')
      .not('pending_consent_contact_id', 'is', null)
      .lt('consent_deadline_at', now)
      .limit(SWEEP_SCAN_LIMIT),
    admin
      .from('property_location_requests')
      .select(SWEEP_COLUMNS)
      .eq('status', 'pending')
      .not('pending_consent_contact_id', 'is', null)
      .is('consent_deadline_at', null)
      .lt('consent_requested_at', legacyCutoff)
      .limit(SWEEP_SCAN_LIMIT),
  ]);
  return [
    ...((scheduled.data || []) as LocationRequestRow[]),
    ...((legacy.data || []) as LocationRequestRow[]),
  ];
}

/**
 * Closes consent asks whose window has run out. The request is not
 * dropped: the timeout is recorded as a hop, the request lands in the
 * listing side's queue marked as stalled (in-app, push and WhatsApp,
 * per their notification settings), and the intermediary is told it
 * moved on. Returns the number of asks closed.
 */
export async function sweepConsentTimeouts(
  admin: SupabaseClient
): Promise<number> {
  const rows = await loadExpiredConsentAsks(admin);
  const isQuietNow = quietNowChecker(admin);

  let stalled = 0;
  for (const row of rows) {
    if (stalled >= SWEEP_ACT_LIMIT) break;
    if (await isQuietNow(row.account_id)) continue;
    const contactId = row.pending_consent_contact_id!;
    const chain = Array.isArray(row.consent_chain) ? row.consent_chain : [];
    const { data: claimed } = await admin
      .from('property_location_requests')
      .update({
        consent_chain: [
          ...chain,
          {
            contact_id: contactId,
            decision: 'timed_out',
            at: new Date().toISOString(),
          },
        ],
        ...CLEARED_CONSENT_ASK,
      })
      .eq('id', row.id)
      .eq('status', 'pending')
      .eq('pending_consent_contact_id', contactId)
      .eq('consent_requested_at', row.consent_requested_at!)
      .select('id');
    if (!claimed || claimed.length === 0) continue;
    stalled += 1;

    const { data: contact } = await admin
      .from('contacts')
      .select('name')
      .eq('id', contactId)
      .eq('account_id', row.account_id)
      .maybeSingle();
    await notifyOwnerQueue(admin, row, {
      stalledContactName: contact?.name || 'The co-broker',
    });

    const title = await propertyTitle(admin, row.account_id, row.property_id);
    try {
      const notice = await sendWhatsAppMessageAndPersist({
        accountId: row.account_id,
        contactId,
        kind: 'text',
        senderType: 'bot',
        text: buildConsentStalledNotice(title),
        allowChainOnly: true,
      });
      if (!notice.success && !isReengagementError(notice.error)) {
        console.error(
          '[location-requests] Stalled notice failed:',
          notice.error
        );
      }
    } catch (err) {
      console.error('[location-requests] Stalled notice failed:', err);
    }
  }

  return stalled;
}

/**
 * Asks the intermediary whose consent timed out once more, on the
 * listing side's request. Returns 'not_stalled' when the request is not
 * waiting on a timed-out ask, and 'unreachable' when the ask could not
 * be delivered.
 */
export async function reaskStalledConsent(
  admin: SupabaseClient,
  request: LocationRequestRow
): Promise<'asked' | 'unreachable' | 'not_stalled'> {
  const contactId = stalledConsentContactId(request);
  if (!contactId) return 'not_stalled';

  const askedAt = new Date();
  const { data: claimed } = await admin
    .from('property_location_requests')
    .update({
      pending_consent_contact_id: contactId,
      consent_requested_at: askedAt.toISOString(),
    })
    .eq('id', request.id)
    .eq('account_id', request.account_id)
    .eq('status', 'pending')
    .is('pending_consent_contact_id', null)
    .select('id');
  if (!claimed || claimed.length === 0) return 'not_stalled';

  const releaseClaim = () =>
    admin
      .from('property_location_requests')
      .update({ ...CLEARED_CONSENT_ASK })
      .eq('id', request.id)
      .eq('pending_consent_contact_id', contactId)
      .eq('consent_requested_at', askedAt.toISOString());

  const readChain = Array.isArray(request.consent_chain)
    ? request.consent_chain
    : [];
  const { data: current } = await admin
    .from('property_location_requests')
    .select('consent_chain')
    .eq('id', request.id)
    .eq('account_id', request.account_id)
    .maybeSingle();
  const currentChain = Array.isArray(current?.consent_chain)
    ? (current.consent_chain as LocationRequestRow['consent_chain'])
    : [];
  const lastHop = currentChain[currentChain.length - 1];
  if (
    currentChain.length !== readChain.length ||
    lastHop?.decision !== 'timed_out' ||
    lastHop.contact_id !== contactId
  ) {
    await releaseClaim();
    return 'not_stalled';
  }

  if (!(await sendConsentAsk(admin, request, contactId, false))) {
    await releaseClaim();
    return 'unreachable';
  }

  const { remindAt, deadlineAt } = await consentScheduleFor(
    admin,
    request.account_id,
    askedAt
  );
  await admin
    .from('property_location_requests')
    .update({
      consent_remind_at: remindAt.toISOString(),
      consent_reminded_at: null,
      consent_deadline_at: deadlineAt.toISOString(),
    })
    .eq('id', request.id)
    .eq('pending_consent_contact_id', contactId)
    .eq('consent_requested_at', askedAt.toISOString());
  return 'asked';
}

// ── Re-share links ──────────────────────────────────────────────
// A co-broker holding a forwarded link mints their own attributed
// link so onward forwarding stays visible to the consent chain.

/** True when the contact is a recorded re-sharer of this property —
 *  which makes them a consent-chain intermediary regardless of their
 *  Engine classification. */
export async function hasReshareLink(
  admin: SupabaseClient,
  accountId: string,
  propertyId: string,
  contactId: string
): Promise<boolean> {
  const { data } = await admin
    .from('property_reshare_links')
    .select('id')
    .eq('account_id', accountId)
    .eq('property_id', propertyId)
    .eq('contact_id', contactId)
    .maybeSingle();
  return Boolean(data);
}

/** The personalized forwardable showcase link for a re-sharer. */
export function buildReshareUrl(args: {
  propertyIdOrCode: string;
  contactId: string;
}): string {
  return `${revealBaseUrl()}/?property_id=${encodeURIComponent(args.propertyIdOrCode)}&mode=view&v=${encodeURIComponent(args.contactId)}`;
}

/** WhatsApp message delivering a re-sharer their personal link — they
 *  forward it onward from their own chat. */
export function buildReshareLinkMessage(args: {
  name: string;
  propertyTitle: string;
  link: string;
}): string {
  return (
    `🔗 Hi ${args.name}, here is your personal share link for *${args.propertyTitle}*:\n\n` +
    `${args.link}\n\n` +
    `Forward this link when you share the property onward. Location requests coming ` +
    `through it will reach you first for your consent — and the requester's details ` +
    `stay private to you.`
  );
}

/**
 * Records `contactId` as a re-sharer of the property under
 * `parentContactId` (NULL = shared to them by the listing side).
 * First recorded parent wins — a later mint must not rewire an
 * existing chain out from under earlier requests.
 */
export async function recordReshareLink(
  admin: SupabaseClient,
  args: {
    accountId: string;
    propertyId: string;
    contactId: string;
    parentContactId: string | null;
  }
): Promise<void> {
  const { data: existing } = await admin
    .from('property_reshare_links')
    .select('id')
    .eq('account_id', args.accountId)
    .eq('property_id', args.propertyId)
    .eq('contact_id', args.contactId)
    .maybeSingle();
  if (existing) return;

  const { error } = await admin.from('property_reshare_links').insert({
    account_id: args.accountId,
    property_id: args.propertyId,
    contact_id: args.contactId,
    parent_contact_id: args.parentContactId,
  });
  if (error && error.code !== '23505') {
    console.error('[location-requests] Reshare insert failed:', error);
  }
}

export type ChatLocationRequestOutcome = 'filed' | 'pending' | 'sent';

/** A lead asking on WhatsApp for the exact location of a guarded
 *  listing in their thread: the same direct request the showcase's
 *  Exact location button files, so the listing side gets it in their
 *  approval queue and an approval reaches the lead on the reveal
 *  template. A request already pending is not filed again, and a lead
 *  whose approved link is still valid is pointed back at it. Returns
 *  null when nothing could be filed. */
export async function fileChatLocationRequest(
  admin: SupabaseClient,
  args: {
    accountId: string;
    propertyId: string;
    contactId: string;
    requesterName: string | null;
    requesterPhone: string;
  }
): Promise<ChatLocationRequestOutcome | null> {
  const phone = normalizePhoneWithCountryCode(args.requesterPhone);
  if (!phone) return null;

  const { data: recent, error: recentErr } = await admin
    .from('property_location_requests')
    .select('id, status, share_token_expires_at, share_sent_at')
    .eq('account_id', args.accountId)
    .eq('property_id', args.propertyId)
    .eq('requester_phone', phone)
    .in('status', ['pending', 'approved'])
    .order('created_at', { ascending: false })
    .limit(5);
  if (recentErr) {
    console.error('[location-requests] Chat request lookup failed:', recentErr);
    return null;
  }
  const rows = (recent ?? []) as Array<{
    status: string;
    share_token_expires_at: string | null;
    share_sent_at: string | null;
  }>;
  if (rows.some((r) => r.status === 'pending')) return 'pending';
  const liveApproved = rows.filter(
    (r) =>
      r.status === 'approved' &&
      r.share_token_expires_at !== null &&
      new Date(r.share_token_expires_at).getTime() > Date.now()
  );
  if (liveApproved.some((r) => r.share_sent_at !== null)) return 'sent';
  if (liveApproved.length > 0) return null;

  const { data: request, error } = await admin
    .from('property_location_requests')
    .insert({
      account_id: args.accountId,
      property_id: args.propertyId,
      contact_id: args.contactId,
      requester_name: args.requesterName?.trim() || phone,
      requester_phone: phone,
      status: 'pending',
      scope: 'location',
    })
    .select(
      'id, account_id, property_id, requester_name, requester_phone, via_contact_id, scope'
    )
    .single();
  if (error || !request) {
    console.error('[location-requests] Chat request insert failed:', error);
    return null;
  }

  await notifyOwnerQueue(admin, request as LocationRequestRow);
  return 'filed';
}
