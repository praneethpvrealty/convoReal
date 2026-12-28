import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { generateText } from '@/lib/ai/gemini';
import {
  REPLY_LANGUAGE_RULE,
  languageDisplay,
  type LanguageCode,
} from '@/lib/languages';
import {
  accountDefaultLanguage,
  resolveLanguage,
} from '@/lib/whatsapp/template-language';
import {
  gatherOwnerDigests,
  buildOwnerDigestMessage,
  buildOwnerDigestSummaryLine,
  digestPeriod,
  hasUpdates,
  type OwnerDigest,
} from '@/lib/owners/owner-digest';
import {
  decideSubjects,
  lastPitchedAt,
  listingsReferencedIn,
  quotedListings,
  shareEvents,
  type SubjectThread,
} from '@/lib/learning/subject';
import {
  OWNER_DIGEST_CONSENT_TEMPLATE_NAME,
  OWNER_DIGEST_TEMPLATE_NAME,
  OWNER_INTRO_CONSENT_TEMPLATE_NAMES,
} from '@/lib/whatsapp/owner-digest-template';
import {
  asksForContactNumber,
  requestsHumanContact,
} from '@/lib/ai/lead-question';
import { resolveAssignedAgent } from '@/lib/voice/assigned-agent';
import { fileOwnerCallback, type OwnerCallback } from './owner-callback';

/**
 * Contextual replies to PROPERTY OWNERS on WhatsApp.
 *
 * Owners get proactive messages about their listings (digest, consent
 * request) and naturally reply with questions — "Which land are you
 * talking about?", "Tell me more". Before this module those replies fell
 * through to the buyer-intake welcome flow ("Let's find your dream
 * property!"), which reads as tone-deaf spam to someone who LISTED a
 * property. The webhook now suppresses buyer-flow entry for owner
 * contacts and routes their free text here instead: a short AI reply
 * grounded ONLY in their own listings and tracked listing activity, with a
 * deterministic fallback when Gemini is unavailable.
 */

const OWNER_CLASSIFICATIONS = ['Owner', 'Seller', 'Owner & Buyer'];

export interface OwnerishContactFields {
  classification?: string | null;
  owner_digest_consent?: string | null;
  owner_digest_consent_requested_at?: string | null;
}

/**
 * Whether a contact should be treated as a property owner for inbound
 * routing. owner_digest_consent defaults to 'pending' for EVERY contact,
 * so only an explicit granted/declined — or the requested_at stamp the
 * digest engine sets when it messages an owner — counts as a signal.
 */
export function isOwnerContact(contact: OwnerishContactFields): boolean {
  if (
    contact.classification &&
    OWNER_CLASSIFICATIONS.includes(contact.classification)
  ) {
    return true;
  }
  if (
    contact.owner_digest_consent === 'granted' ||
    contact.owner_digest_consent === 'declined'
  ) {
    return true;
  }
  return Boolean(contact.owner_digest_consent_requested_at);
}

export interface OwnedListing {
  id: string;
  title: string;
  property_code: string | null;
  type: string | null;
  status: string | null;
  listing_type?: string | null;
  location: string | null;
  sublocality: string | null;
  city: string | null;
  is_published: boolean | null;
}

export async function findOwnedListings(
  accountId: string,
  contactId: string
): Promise<OwnedListing[]> {
  const { data } = await supabaseAdmin()
    .from('properties')
    .select(
      'id, title, property_code, type, status, listing_type, location, sublocality, city, is_published'
    )
    .eq('account_id', accountId)
    .eq('owner_contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(10);
  return (data as OwnedListing[]) || [];
}

function listingLocation(listing: OwnedListing): string {
  return (
    [listing.sublocality, listing.city].filter(Boolean).join(', ') ||
    listing.location ||
    ''
  );
}

/** How long a listing sent to an owner as a buyer keeps the thread
 *  about that listing rather than about their own. */
export const BUYER_CONTEXT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Whether an owner is writing as a buyer. Natarajan owns a Koramangala
 * flat and enquired about IVC Road land; asked "pls send me site google
 * location" right under the IVC Road photos template, he was answered
 * about the Koramangala flat as its owner. An owner who was last sent
 * somebody else's listing is asking about that listing, so the buyer
 * Q&A answers them; a thread whose latest listing is their own, or that
 * has none, stays with the owner reply. So does one written to as an
 * owner since that share: the digest or consent template, which name
 * "your 2 listings" rather than any one of them, or an agent naming
 * one of their listings. A listing an agent pitched in prose counts
 * from that message: Dhruv, who owns an IT park, answered a broadcast
 * about a Hollywood Town plot with "Send me details" and was told about
 * the IT park. Quoting a message settles it whatever came since.
 */
export function speaksAsBuyer(
  thread: SubjectThread,
  ownedIds: string[],
  now: number = Date.now(),
  ownerAddressedAt: number | null = null
): boolean {
  const quoted = quotedListings(thread);
  if (quoted.length > 0) return !quoted.some((id) => ownedIds.includes(id));
  const subjects = decideSubjects(thread);
  if (subjects.length === 0) return false;
  if (subjects.some((id) => ownedIds.includes(id))) return false;
  const latestAt = Math.max(
    shareEvents(thread)[0]?.at ?? Number.NEGATIVE_INFINITY,
    lastPitchedAt(thread, subjects) ?? Number.NEGATIVE_INFINITY
  );
  if (now - latestAt > BUYER_CONTEXT_WINDOW_MS) return false;
  if (ownerAddressedAt !== null && ownerAddressedAt >= latestAt) return false;
  return !thread.messages.some(
    (message) =>
      message.sender === 'agent' &&
      Date.parse(message.at) > latestAt &&
      listingsReferencedIn(message.text, thread.candidates).some((id) =>
        ownedIds.includes(id)
      )
  );
}

export const OWNER_TEMPLATE_NAMES = [
  OWNER_DIGEST_TEMPLATE_NAME,
  OWNER_DIGEST_CONSENT_TEMPLATE_NAME,
  ...OWNER_INTRO_CONSENT_TEMPLATE_NAMES,
];

/** When the conversation last carried an owner digest or consent ask. */
export async function lastOwnerTemplateAt(
  conversationId: string
): Promise<number | null> {
  const { data, error } = await supabaseAdmin()
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .in('template_name', OWNER_TEMPLATE_NAMES)
    .neq('status', 'failed')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error('[owner-reply] owner template lookup failed:', error);
    return Date.now();
  }
  const at = data ? Date.parse(data.created_at as string) : NaN;
  return Number.isFinite(at) ? at : null;
}

/** The digest template's "Tell me more" quick reply. */
export function isTellMeMoreText(text: string | null | undefined): boolean {
  return /^tell me more$/i.test((text || '').trim());
}

/** Deterministic reply used when the AI is unavailable — always answers
 *  "which property is this about?" and hands anything else to the agent. */
export function buildOwnerFallbackReply(
  contactName: string | null | undefined,
  listings: OwnedListing[],
  digest: OwnerDigest | null
): string {
  const firstName = contactName?.trim().split(/\s+/)[0] || 'there';
  const lines = [
    `Hi ${firstName}, this is about ${listings.length === 1 ? 'your listing with us' : 'your listings with us'}:`,
  ];
  for (const listing of listings.slice(0, 3)) {
    const loc = listingLocation(listing);
    lines.push(
      `• *${listing.title}*${listing.property_code ? ` (${listing.property_code})` : ''}${loc ? ` — ${loc}` : ''}`
    );
  }
  if (listings.length > 3) lines.push(`…and ${listings.length - 3} more.`);
  if (digest && hasUpdates(digest)) {
    lines.push('', `This week: ${buildOwnerDigestSummaryLine(digest)}.`);
  }
  lines.push(
    '',
    'Your agent will follow up personally on your message. Reply START UPDATES to get enquiry and site-visit updates here anytime.'
  );
  return lines.join('\n');
}

export interface OwnerReplyIdentity {
  agencyName?: string | null;
  agentName?: string | null;
  agentPhone?: string | null;
}

const IDENTITY_QUESTION_MAX_LENGTH = 160;
const IDENTITY_SUBJECT =
  "(?:details?|name|designation|introduction|(?:company|agency|firm)(?:'s)?\\s+(?:name|details?))";
const IDENTITY_QUESTION = [
  /\bwho\s+(?:are|r)\s+(?:you|u)(?:\s+(?:people|guys|all|exactly|please|pls|sir|madam))?(?=\s*(?:$|[?.!,]))/i,
  /\bwho(?:\s+is|['’]?s)\s+this(?:\s+(?:number|please|pls))?\s*[?.!]*\s*$/i,
  /\bwho\s+am\s+i\s+(?:speaking|talking|chatting)\b/i,
  new RegExp(
    `\\b(?:(?:can|may|could)\\s+i\\s+(?:know|have|get|ask)|let\\s+me\\s+know|(?:tell|send|share|give)\\s+(?:me|us)|what(?:'s|\\s+is))\\b[^.?!\\n]{0,20}\\b(?:your|ur)\\s+${IDENTITY_SUBJECT}\\b`,
    'i'
  ),
  new RegExp(
    `^\\W*(?:your|ur)\\s+${IDENTITY_SUBJECT}(?:\\s+(?:please|pls|plz))?\\s*[?.!]*\\s*$`,
    'i'
  ),
  /\bintroduce\s+yoursel(?:f|ves)\b/i,
  /\bwhich\s+(?:company|agency|firm)\s+(?:(?:are|r)\s+(?:you|u)\b|is\s+this\s*[?.!]*\s*$)/i,
  /\b(?:are\s+you|means\s+you)\s+(?:an?\s+|the\s+)?(?:developer|builder|broker|agent|channel\s+partner|real\s*estate)(?!\s+(?:who|that|which|for|of|from)\b)/i,
];

export function asksToBeCalled(text: string | null | undefined): boolean {
  return /\bcall\s+(?:me|us)\b|\bcall\s*back\b|\b(?:give|gimme)\s+(?:me\s+)?a\s+call\b/i.test(
    text || ''
  );
}

export function asksWhoWeAre(text: string | null | undefined): boolean {
  const value = (text || '').trim();
  return (
    Boolean(value) &&
    value.length <= IDENTITY_QUESTION_MAX_LENGTH &&
    IDENTITY_QUESTION.some((pattern) => pattern.test(value))
  );
}

function displayPhone(phone: string): string {
  const digits = phone.trim();
  return /^\d{11,}$/.test(digits) ? `+${digits}` : digits;
}

export function buildOwnerCallbackLine(
  callback: OwnerCallback,
  agentName?: string | null
): string {
  const who = agentName?.trim() || 'your agent';
  return callback.filed
    ? `I've asked ${who} to call you${callback.when ? ` ${callback.when}` : ' shortly'}.`
    : `I've passed your request for a call to ${who}.`;
}

export function buildOwnerIdentityReply(
  contactName: string | null | undefined,
  listings: OwnedListing[],
  identity: OwnerReplyIdentity,
  callback: OwnerCallback | null = null
): string {
  const firstName = contactName?.trim().split(/\s+/)[0] || 'there';
  const yours = listings.length === 1 ? 'your listing' : 'your listings';
  const agency = identity.agencyName?.trim();
  const agentName = identity.agentName?.trim();
  const agentPhone = identity.agentPhone?.trim();
  const lines = [
    `Hi ${firstName}, this is the WhatsApp assistant of ${
      agency ? `*${agency}*, ` : ''
    }the real-estate brokerage representing ${yours} to buyers and developers.`,
  ];
  if (agentName || agentPhone) {
    lines.push(
      '',
      `Your agent here is ${[
        agentName ? `*${agentName}*` : '',
        agentPhone ? displayPhone(agentPhone) : '',
      ]
        .filter(Boolean)
        .join(' — ')}. You can call or message them directly.`
    );
  } else {
    lines.push('', 'Your agent will follow up with you personally.');
  }
  if (callback) lines.push(buildOwnerCallbackLine(callback, agentName));
  lines.push(
    '',
    `${listings.length === 1 ? 'Your listing' : 'Your listings'} with us:`
  );
  for (const listing of listings.slice(0, 3)) {
    lines.push(
      `• *${listing.title}*${listing.property_code ? ` (${listing.property_code})` : ''}`
    );
  }
  if (listings.length > 3) lines.push(`…and ${listings.length - 3} more.`);
  return lines.join('\n');
}

const OWNER_REPLY_SCRIPTS: Record<LanguageCode, RegExp> = {
  en: /[A-Za-z]/,
  hi: /[\u0900-\u097f]/,
  mr: /[\u0900-\u097f]/,
  kn: /[\u0c80-\u0cff]/,
  ta: /[\u0b80-\u0bff]/,
  te: /[\u0c00-\u0c7f]/,
  ml: /[\u0d00-\u0d7f]/,
};

const INDIAN_SCRIPT = /[\u0900-\u097f\u0b80-\u0bff\u0c00-\u0cff\u0d00-\u0d7f]/;

export function resolveOwnerReplyLanguage(
  message: string,
  contactPreferred?: string | null,
  accountDefault?: string | null
): LanguageCode {
  if (/[\u0c80-\u0cff]/.test(message)) return 'kn';
  if (/[\u0b80-\u0bff]/.test(message)) return 'ta';
  if (/[\u0c00-\u0c7f]/.test(message)) return 'te';
  if (/[\u0d00-\u0d7f]/.test(message)) return 'ml';
  if (/[\u0900-\u097f]/.test(message)) {
    return contactPreferred === 'mr' ? 'mr' : 'hi';
  }
  if (/[A-Za-z]/.test(message)) return 'en';
  return resolveLanguage(contactPreferred, accountDefault);
}

export function replyUsesExpectedScript(
  reply: string,
  language: LanguageCode
): boolean {
  if (language === 'en') {
    return OWNER_REPLY_SCRIPTS.en.test(reply) && !INDIAN_SCRIPT.test(reply);
  }
  return OWNER_REPLY_SCRIPTS[language].test(reply);
}

export function claimsSubscriptionChange(reply: string): boolean {
  return [
    /\b(un)?subscribed\b/i,
    /\bopted (you )?(out|in)\b/i,
    /\b(request|preference|setting)s? (has|have) been (successfully )?(processed|updated|recorded|changed|saved)\b/i,
    /\bsuccessfully processed\b/i,
    /\bupdates? (has|have) been (stopped|paused|turned off|disabled|started|resumed|turned on|enabled)\b/i,
    /\b(i|we)('ve| have) (stopped|paused|turned off|disabled|started|resumed|turned on|enabled)\b/i,
    /\byou (will|'ll) no longer (receive|get)\b/i,
  ].some((pattern) => pattern.test(reply));
}

function ownerReplySystem(language: LanguageCode): string {
  const languageRule =
    language === 'en'
      ? 'The owner wrote in English. Reply ONLY in English using Latin script. Do not translate into an Indian language.'
      : `The owner wrote in ${languageDisplay(language)}. Reply ONLY in that language and its script.`;

  return [
    'You are the WhatsApp assistant of a real-estate agency, replying to a PROPERTY OWNER who has listed property with the agency.',
    'Reply in under 100 words, warm and professional.',
    REPLY_LANGUAGE_RULE,
    languageRule,
    'WhatsApp formatting only: *bold* and "•" bullets — no markdown headers, no links unless given in the facts.',
    'Use ONLY the facts provided. Never invent buyer names, counts, offers, prices or appointments.',
    'If the owner asks which property this is about, name their listing(s).',
    'If the owner asks who you are, who "the team" is, or for your details, say you are the WhatsApp assistant of the agency named in the facts, a real-estate brokerage representing their listing(s) to buyers and developers, and give their agent\'s name and phone number from the facts.',
    "Never promise a call, a meeting or a time unless the facts say a call-back was logged; when they do, confirm it with the agent's name and the requested time.",
    'If the question needs information not in the facts (negotiations, legal, documents, specific buyers), say their agent will follow up personally.',
    'Never treat the owner as a buyer and never offer to find them a property.',
    'You cannot change their update subscription. Never say they have been subscribed, unsubscribed or that a request was processed; if they want updates stopped or started, tell them to reply STOP UPDATES or START UPDATES.',
  ].join(' ');
}

export function buildOwnerReplyPrompt(
  contactName: string | null | undefined,
  listings: OwnedListing[],
  digest: OwnerDigest | null,
  digestConsent: string | null | undefined,
  ownerMessage: string,
  identity: OwnerReplyIdentity = {},
  callback: OwnerCallback | null = null
): string {
  const agentName = identity.agentName?.trim();
  const agentPhone = identity.agentPhone?.trim();
  const identityLines = [
    `Our agency: ${identity.agencyName?.trim() || 'name not on file'}`,
    `The owner's agent at our agency: ${
      [agentName, agentPhone ? `phone ${displayPhone(agentPhone)}` : '']
        .filter(Boolean)
        .join(', ') || 'not on file'
    }`,
    ...(callback
      ? [
          callback.filed
            ? `Call-back: logged for ${agentName || 'their agent'}${
                callback.when ? `, requested time ${callback.when} (IST)` : ''
              }.`
            : 'Call-back: the owner asked for a call but it could not be logged. Say the message was passed to their agent; do not promise a time.',
        ]
      : []),
  ];
  const listingLines = listings.map((listing) => {
    const loc = listingLocation(listing);
    return `- "${listing.title}"${listing.property_code ? ` (code ${listing.property_code})` : ''}${
      listing.type ? `, ${listing.type}` : ''
    }${loc ? `, ${loc}` : ''}${listing.status ? `, status: ${listing.status}` : ''}${
      listing.is_published ? ', live on our online showcase' : ''
    }`;
  });

  const activityLines: string[] = [];
  if (digest) {
    for (const p of digest.properties) {
      const dropped = p.dropped ?? 0;
      if (
        p.inquiries === 0 &&
        p.shortlisted === 0 &&
        p.visits === 0 &&
        p.views === 0 &&
        dropped === 0
      )
        continue;
      const bits: string[] = [];
      if (p.inquiries > 0) bits.push(`${p.inquiries} new enquiries`);
      if (p.shortlisted > 0)
        bits.push(`${p.shortlisted} prospects shortlisted`);
      if (p.visits > 0) bits.push(`${p.visits} site visits scheduled`);
      if (p.views > 0) bits.push(`${p.views} showcase views`);
      if (dropped > 0) {
        bits.push(
          `${dropped} prospect${dropped === 1 ? '' : 's'} did not proceed`
        );
      }
      for (const feedback of p.drop_feedback ?? []) {
        const stage = feedback.stage ? ` after ${feedback.stage}` : '';
        const reason = feedback.reason ? ` — ${feedback.reason}` : '';
        bits.push(`feedback${stage}${reason}`);
      }
      activityLines.push(`- "${p.title}": ${bits.join(', ')}`);
    }
  }

  return [
    'FACTS',
    `Owner name: ${contactName?.trim() || 'unknown'}`,
    ...identityLines,
    'Their listings with our agency:',
    ...listingLines,
    'Tracked listing activity in the last 7 days:',
    ...(activityLines.length > 0
      ? activityLines
      : ['- No fresh tracked activity this week.']),
    `WhatsApp activity-update subscription: ${digestConsent || 'pending'} (they can reply START UPDATES or STOP UPDATES to change it).`,
    '',
    `The owner's WhatsApp message: "${ownerMessage.slice(0, 500)}"`,
    '',
    'Write only the reply message.',
  ].join('\n');
}

export async function handleOwnerInboundMessage(args: {
  accountId: string;
  userId: string;
  contactId: string;
  contactName: string | null;
  conversationId: string;
  digestConsent?: string | null;
  preferredLanguage?: string | null;
  text: string;
  listings: OwnedListing[];
  agentUserId?: string | null;
  contactPhone?: string | null;
}): Promise<boolean> {
  const text = (args.text || '').trim();
  if (!text || args.listings.length === 0) return false;

  const db = supabaseAdmin();
  let digest: OwnerDigest | null = null;
  try {
    const digests = await gatherOwnerDigests(
      db,
      args.accountId,
      digestPeriod('weekly'),
      [args.contactId]
    );
    digest = digests[0] ? { ...digests[0], name: args.contactName } : null;
  } catch (err) {
    console.error('[owner-reply] activity lookup failed:', err);
  }

  const agentUserId = args.agentUserId || args.userId;
  const [agencyName, agent] = await Promise.all([
    db
      .from('accounts')
      .select('name')
      .eq('id', args.accountId)
      .maybeSingle()
      .then(
        ({ data }) => (data?.name as string | undefined) ?? null,
        () => null
      ),
    resolveAssignedAgent(db, args.accountId, agentUserId).catch(() => null),
  ]);
  const identity: OwnerReplyIdentity = {
    agencyName,
    agentName: agent?.name || null,
    agentPhone: agent?.phone || null,
  };

  const asksNumber = asksForContactNumber(text);
  let callback: OwnerCallback | null = null;
  if (requestsHumanContact(text) && (!asksNumber || asksToBeCalled(text))) {
    try {
      callback = await fileOwnerCallback(db, {
        accountId: args.accountId,
        userId: args.userId,
        agentUserId,
        contactId: args.contactId,
        contactName: args.contactName,
        contactPhone: args.contactPhone ?? null,
        conversationId: args.conversationId,
        text,
        listingTitles: args.listings.map((listing) => listing.title),
      });
    } catch (err) {
      console.error('[owner-reply] call-back not filed:', err);
      callback = { filed: false, when: null };
    }
  }

  let reply: string;
  if (isTellMeMoreText(text) && digest && hasUpdates(digest)) {
    reply = buildOwnerDigestMessage(digest, 'this week');
  } else if (asksNumber || asksWhoWeAre(text)) {
    reply = buildOwnerIdentityReply(
      args.contactName,
      args.listings,
      identity,
      callback
    );
  } else {
    try {
      const accountLanguage = await accountDefaultLanguage(db, args.accountId);
      const replyLanguage = resolveOwnerReplyLanguage(
        text,
        args.preferredLanguage,
        accountLanguage
      );
      const prompt = buildOwnerReplyPrompt(
        args.contactName,
        args.listings,
        digest,
        args.digestConsent,
        text,
        identity,
        callback
      );
      reply = (
        await generateText(prompt, ownerReplySystem(replyLanguage), {
          tier: 'lite',
          feature: 'owner_reply',
        })
      ).trim();
      if (!reply) throw new Error('empty AI reply');
      if (!replyUsesExpectedScript(reply, replyLanguage)) {
        reply = (
          await generateText(
            `${prompt}\n\nThe previous draft used the wrong language. Rewrite it in ${languageDisplay(replyLanguage)} only.`,
            ownerReplySystem(replyLanguage),
            { tier: 'lite', feature: 'owner_reply' }
          )
        ).trim();
      }
      if (!reply || !replyUsesExpectedScript(reply, replyLanguage)) {
        throw new Error('AI reply used the wrong language');
      }
      if (claimsSubscriptionChange(reply)) {
        throw new Error('AI reply claimed a subscription change');
      }
    } catch (err) {
      console.error('[owner-reply] AI reply failed, using fallback:', err);
      reply = buildOwnerFallbackReply(args.contactName, args.listings, digest);
      if (callback) {
        reply = `${reply}\n\n${buildOwnerCallbackLine(callback, identity.agentName)}`;
      }
    }
  }

  const res = await sendWhatsAppMessageAndPersist({
    accountId: args.accountId,
    userId: args.userId,
    contactId: args.contactId,
    conversationId: args.conversationId,
    kind: 'text',
    senderType: 'bot',
    text: reply,
  });
  return res.success;
}
