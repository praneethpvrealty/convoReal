/**
 * Lead qualification over WhatsApp.
 *
 * The lead-sync auto-reply asks every new portal lead for their
 * requirements and budget. This module is the listener behind that
 * question: it files the answer on the contact and replies, either
 * with the next missing qualifier or with matching inventory.
 *
 * The ladder is type → budget → location, and its state is derived
 * from the contact's own pref_* columns rather than a session row, so
 * an agent filling a field in the CRM moves the conversation on and a
 * half-finished thread never goes stale.
 *
 * Never throws: a qualification failure must leave the lead in the
 * Inbox for a human, not break the webhook.
 */

import {
  isListingHidden,
  sendableListingIds,
  sendableMatches,
} from '@/lib/moderation/listing-hold';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendTextMessage } from '@/lib/whatsapp/meta-api';
import {
  buildPreferenceSourceText,
  extractContactPreferences,
  listingTypesFromCurrentTurn,
  preferenceSourceHash,
  EMPTY_PREFERENCES,
  type ExtractedPreferences,
} from '@/lib/ai/preference-extraction';
import {
  generateMatchEventForContact,
  rankPropertiesForContact,
  type RankedPropertyMatch,
} from '@/lib/radar/engine';
import { buildPropertyAlertParams } from '@/lib/whatsapp/property-alert-template';
import { isEnquiryBudgetAnchor } from '@/lib/matching';
import {
  asksForInventory,
  carriesRequirementSignal,
  splitRequirementSections,
  statesBudget,
} from '@/lib/ai/requirement-signal';
import {
  applySizeAnchor,
  parseRelativeSizeSignal,
} from '@/lib/ai/size-feedback';
import { toSquareFeet } from '@/lib/ai/listing-derivations';
import {
  isBuyerRequirementMessage,
  routeLeadMessage,
  standsDownFromQualification,
} from '@/lib/ai/lead-routing';
import { detailsRequestForSharedListing } from '@/lib/ai/named-share';
import { propertyShowcaseUrl } from '@/lib/share-message-builder';
import { accountShowcaseOrigin } from '@/lib/showcase/account-showcase-url';
import { burnCredits } from '@/lib/credits/burn';
import { AI_FEATURE_COSTS } from '@/lib/credits/types';
import { recordLearnedFacts } from '@/lib/learning/record';
import { valuesDiffer } from '@/lib/learning/fields';
import {
  requirementReviewAlreadyShown,
  sendRequirementReview,
} from '@/lib/whatsapp/requirement-review';
import { logListingsSent } from '@/lib/whatsapp/share-property-send';
import { visibleTagSuggestions } from '@/lib/contact-preferences';
import {
  createRequirementProfile,
  hasStructuredRequirement,
  resolveRequirementSource,
} from '@/lib/requirements/profiles';
import { claimBuyerConsentAsk } from '@/lib/buyer/consent-ask';
import { localityStemsMatch, textNamesLocality } from '@/lib/locality-match';
import { normalizePropertyType } from '@/lib/property-types';
import { CATEGORY_SUBTYPES } from '@/lib/search-parser';
import { canonicalBengaluruZone } from '@/lib/bengaluru-zones';
import { isBotPaused } from '@/lib/conversations/bot-pause';
import type { Contact, ContactRequirementProfile, Property } from '@/types';
import { formatInrCompact } from '@/lib/format/currency';
import { greetingName } from '@/lib/contacts/greeting-name';
import { ENQUIRY_ACK_PROMISE } from '@/lib/whatsapp/enquiry-card';

export type QualifierField = 'type' | 'intent' | 'budget' | 'location';

/** Classifications the buyer ladder is allowed to run for. A Seller or
 *  Owner answering this number is not stating a buying requirement. */
const QUALIFIABLE_CLASSIFICATIONS = ['Buyer', 'Agent', 'Owner & Buyer'];

/** Whether processBuyerQualificationMessage will take a requirement
 *  this contact states, so a caller that stands down for it knows the
 *  message will still be filed. */
export function qualifiesForLadder(
  config: { auto_qualify_leads?: boolean | null } | null,
  contact: {
    requirement_active?: boolean | null;
    classification?: string | null;
  } | null
): boolean {
  if (!config || config.auto_qualify_leads === false) return false;
  if (!contact || contact.requirement_active === false) return false;
  return QUALIFIABLE_CLASSIFICATIONS.includes(
    contact.classification || 'Buyer'
  );
}

/** Recent messages used to avoid re-sending listings while a buyer is
 *  answering an earlier shortlist. Human ownership is determined by
 *  the latest outbound message in the wider thread window below. */
const RECENT_CONTEXT_WINDOW = 6;

/** Messages scanned for the rungs the ladder has already asked. Wider
 *  than the recent context window on purpose: a lead who answered the budget
 *  question two shortlists ago was asked it again once it scrolled
 *  past the last six messages, and answered "Purchase" again. */
const ASKED_WINDOW = 40;

export function humanOwnsQualificationThread(
  messages: { sender_type?: string | null }[]
): boolean {
  return (
    messages.find((message) => message.sender_type !== 'customer')
      ?.sender_type === 'agent'
  );
}

/** Listings per reply. Three is a shortlist; more reads as a dump. */
export const MAX_MATCHES_SENT = 3;

/** Localities offered as chips on the location question. */
const MAX_AREA_SUGGESTIONS = 3;

const BARE_LOCALITY_FIELDS = [
  'locality_canonical',
  'sublocality',
  'project',
] as const;

type InventoryLocalityRow = Partial<
  Record<(typeof BARE_LOCALITY_FIELDS)[number], string | null>
> & { type?: string | null };

type SectorCategory =
  'residential' | 'commercial' | 'industrial' | 'agricultural';

function propertySector(type?: string | null): SectorCategory | null {
  const normalized = normalizePropertyType(type)?.toLowerCase() || '';
  if (!normalized) return null;
  if (normalized.startsWith('commercial')) return 'commercial';
  if (normalized.startsWith('industrial') || normalized.includes('warehouse'))
    return 'industrial';
  if (normalized.startsWith('agricultural') || normalized.startsWith('farm'))
    return 'agricultural';
  return 'residential';
}

function inventoryRowsForPreferences(
  rows: InventoryLocalityRow[],
  prefs: ExtractedPreferences
): InventoryLocalityRow[] {
  const sectorCategories = new Set<SectorCategory>();
  for (const category of prefs.property_categories) {
    if (
      category === 'residential' ||
      category === 'commercial' ||
      category === 'industrial' ||
      category === 'agricultural'
    ) {
      sectorCategories.add(category);
    }
  }
  for (const type of prefs.property_types) {
    const sector = propertySector(type);
    if (sector) sectorCategories.add(sector);
  }
  if (sectorCategories.size === 0) return rows;

  const relevant = rows.filter((row) => {
    const sector = propertySector(row.type);
    return sector ? sectorCategories.has(sector) : false;
  });
  return relevant.length > 0 ? relevant : rows;
}

function localityReplyCore(text: string): string | null {
  const clean = text
    .trim()
    .replace(/[?.!]+$/g, '')
    .trim();
  const conversational = /^(?:what|how)\s+about\s+(.+)$/i.exec(clean)?.[1];
  const withoutOptions = (conversational || clean)
    .replace(/\s+(?:any\s+)?options?$/i, '')
    .trim();
  if (!withoutOptions || withoutOptions.split(/\s+/).length > 4) return null;
  // "Where in Whitefield" asks where a listing is; it never answers
  // which area the buyer wants.
  if (
    /^(?:where|whr|which|what|how|why|when|is|are|can|do|does)\b/i.test(
      withoutOptions
    )
  )
    return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\s.'&/-]*$/u.test(withoutOptions)) return null;
  // "Ik", "k": no Indian locality is spelt in two letters, and a reply
  // that short is an acknowledgement.
  if (withoutOptions.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return null;
  if (
    /^(?:hi|hello|hey|ok(?:ay)?|okk+|ik|i know|kk+|hmm+|noted|understood|got it|alright|right|correct|thanks?|thank you|yes|no|sure|fine|done|good (?:morning|afternoon|evening)|more options?|other blocks?)(?:\s+(?:sir|madam|ma'am|bro|ji))?$/i.test(
      withoutOptions
    )
  )
    return null;
  return withoutOptions;
}

export function resolveInventoryLocalityReply(
  text: string,
  rows: InventoryLocalityRow[]
): string | null {
  const requested = localityReplyCore(text);
  if (!requested) return null;
  const zone = canonicalBengaluruZone(requested);
  if (zone) return zone;

  const spelling = (label: string) => label.toLowerCase().replace(/\s+/g, ' ');
  const candidates = BARE_LOCALITY_FIELDS.flatMap((field) =>
    rows
      .map((row) => row[field]?.trim())
      .filter(
        (candidate): candidate is string =>
          !!candidate && localityStemsMatch(candidate, requested)
      )
  );
  return (
    candidates.find(
      (candidate) => spelling(candidate) === spelling(requested)
    ) ??
    candidates[0] ??
    null
  );
}

async function inventoryLocalityReply(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  text: string,
  prefs: ExtractedPreferences
): Promise<string | null> {
  if (!localityReplyCore(text)) return null;
  const { data } = await db
    .from('properties')
    .select('locality_canonical, sublocality, project, type')
    .eq('account_id', accountId)
    .eq('is_published', true)
    .eq('status', 'Available');
  return resolveInventoryLocalityReply(
    text,
    inventoryRowsForPreferences(data || [], prefs)
  );
}

export { carriesRequirementSignal };

function hasType(prefs: ExtractedPreferences): boolean {
  return (
    prefs.property_types.length > 0 || prefs.property_categories.length > 0
  );
}

function hasBudget(prefs: ExtractedPreferences): boolean {
  return prefs.budget_min != null || prefs.budget_max != null;
}

function hasIntent(prefs: ExtractedPreferences): boolean {
  return prefs.listing_types.length > 0;
}

const PURCHASE_BUDGET_FLOOR = 1_000_000;
const COMMERCIAL_PURCHASE_BUDGET_FLOOR = 10_000_000;

export function impliedListingTypes(
  prefs: ExtractedPreferences
): ExtractedPreferences['listing_types'] {
  if (hasIntent(prefs)) return prefs.listing_types;
  const figure = prefs.budget_min ?? prefs.budget_max;
  if (figure == null) return [];
  const sectors = new Set<string>([
    ...prefs.property_categories,
    ...prefs.property_types.map((type) => propertySector(type) ?? ''),
  ]);
  const floor =
    sectors.has('commercial') || sectors.has('industrial')
      ? COMMERCIAL_PURCHASE_BUDGET_FLOOR
      : PURCHASE_BUDGET_FLOOR;
  return figure >= floor ? ['Sale'] : [];
}

export function withImpliedIntent(
  prefs: ExtractedPreferences
): ExtractedPreferences {
  if (hasIntent(prefs)) return prefs;
  const implied = impliedListingTypes(prefs);
  return implied.length ? { ...prefs, listing_types: implied } : prefs;
}

function hasProject(prefs: ExtractedPreferences): boolean {
  return prefs.projects.length > 0;
}

function hasLocation(prefs: ExtractedPreferences): boolean {
  return prefs.areas.length > 0 || hasProject(prefs);
}

// Intent before budget: the band list asks a rent-only lead for a
// monthly figure and everyone else for a sale figure, so asking budget
// first puts the wrong ladder in front of a tenant.
const QUALIFIER_ORDER: QualifierField[] = [
  'type',
  'intent',
  'budget',
  'location',
];

function isAnswered(
  field: QualifierField,
  prefs: ExtractedPreferences
): boolean {
  if (field === 'type') return hasType(prefs);
  if (field === 'intent') return impliedListingTypes(prefs).length > 0;
  if (field === 'budget') return hasBudget(prefs);
  return hasLocation(prefs);
}

/**
 * The first rung of the ladder the contact has not answered, or null
 * when type, intent, budget and location are all known.
 *
 * `asked` are the rungs this thread has already put to the lead. They
 * are skipped rather than repeated: a lead who answers "which area are
 * you looking at?" with "Anywhere. its fine, we buy and build" has
 * answered it — the extraction just has no locality to file, because
 * there isn't one. Asking again produced the same sentence word for
 * word, and would have kept producing it forever. Skipping the rung
 * moves the conversation to the next one, or to the listings, which is
 * what a person would do with the same reply.
 */
export function nextQualifier(
  prefs: ExtractedPreferences,
  asked: QualifierField[] = []
): QualifierField | null {
  for (const field of QUALIFIER_ORDER) {
    if (asked.includes(field)) continue;
    if (!isAnswered(field, prefs)) return field;
  }
  return null;
}

/**
 * The fragment of each rung's question that identifies it in a sent
 * message, so the thread itself records what has been asked and no
 * state has to be kept in step with it. Both phrasings of every rung —
 * the full question and the shortlist postscript — carry their own
 * fragment; a test asserts it, so the two cannot drift apart.
 */
const QUALIFIER_FINGERPRINTS: Record<QualifierField, RegExp> = {
  type: /what kind of property are you looking for|land\/plot, apartment, villa/i,
  intent: /looking to buy or to rent/i,
  budget: /what budget(?: range)? are you working with/i,
  location:
    /which area (?:are you looking at|suits you best)|which areas should i focus on/i,
};

/**
 * True when this bot message is one of the ladder's own questions.
 *
 * The ladder used to claim any reply that followed any bot message,
 * which is only sound while the bot asks nothing else. It asks plenty:
 * a journey check-in ("when should we check back with you?"), a
 * feedback prompt, an alerts opt-in. A client answering the check-in
 * with "By the 5th of September" had that date filed as their BRIEF,
 * their preferences re-extracted from it, and a shortlist pitched
 * fourteen seconds after they had asked to be left until September.
 */
export function isQualifierQuestion(text?: string | null): boolean {
  return QUALIFIER_ORDER.some((field) =>
    QUALIFIER_FINGERPRINTS[field].test(text || '')
  );
}

/** Rungs already put to the lead, read back off the bot's own messages. */
export function askedQualifiers(
  botMessages: (string | null | undefined)[]
): QualifierField[] {
  return QUALIFIER_ORDER.filter((field) =>
    botMessages.some((text) => QUALIFIER_FINGERPRINTS[field].test(text || ''))
  );
}

/**
 * Show listings now instead of asking the next question.
 *
 * A buyer who names a project has given the matcher its most decisive
 * input — src/lib/matching.ts short-circuits its entire hierarchy on
 * one, letting it satisfy location and survive a type mismatch. The
 * ladder did not know that: it ranked projects third, so "if you have
 * any in Swiss town, Hollywood town or oval reef" was answered with
 * "what kind of property are you looking for?" while a matching plot
 * sat in inventory, and the turn budget ran out before it was ever
 * offered.
 *
 * Gated on actually having something to send. With no match the ladder
 * still runs — asking the next question beats "nothing fits, we'll
 * call you", which is where an ungated short-circuit would land every
 * buyer who named a project we have no stock in.
 */
export function shouldSendMatchesNow(
  prefs: ExtractedPreferences,
  matchCount: number
): boolean {
  return matchCount > 0 && hasProject(prefs);
}

function firstName(name?: string | null): string {
  return greetingName(name) || 'there';
}

function formatBudget(prefs: ExtractedPreferences): string {
  const { budget_min: min, budget_max: max } = prefs;
  if (min != null && max != null)
    return `${formatInrCompact(min)}–${formatInrCompact(max)}`;
  if (max != null)
    return `${prefs.budget_anchored ? 'around' : 'up to'} ${formatInrCompact(max)}`;
  if (min != null) return `above ${formatInrCompact(min)}`;
  return '';
}

function formatSize(prefs: ExtractedPreferences): string {
  const sqft = (n: number) => `${Math.round(n).toLocaleString('en-IN')} sq.ft`;
  const { land_area_min_sqft: min, land_area_max_sqft: max } = prefs;
  if (min != null && max != null)
    return min === max ? sqft(min) : `${sqft(min)}–${sqft(max)}`;
  if (max != null) return `up to ${sqft(max)}`;
  if (min != null) return `${sqft(min)}+`;
  return '';
}

function typeAndSize(prefs: ExtractedPreferences): string {
  const size = formatSize(prefs);
  return size ? `${typeLabel(prefs)} of ${size}` : typeLabel(prefs);
}

function knownBrief(prefs: ExtractedPreferences): string {
  return [typeLabel(prefs), formatSize(prefs), formatBudget(prefs)]
    .filter(Boolean)
    .join(', ');
}

export function describeBrief(prefs: ExtractedPreferences): string {
  const type = typeLabel(prefs);
  const size = formatSize(prefs);
  const area = prefs.areas[0] || prefs.projects[0];
  const budget = formatBudget(prefs);
  return [
    `${/^[aeiou]/i.test(type) ? 'an' : 'a'} ${type}`,
    size ? `of ${size}` : '',
    area ? `in ${area}` : '',
    budget ? `at ${budget}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function formatDirectBudget(prefs: ExtractedPreferences): string {
  const { budget_min: min, budget_max: max } = prefs;
  if (min != null && max != null)
    return `${formatInrCompact(min)}–${formatInrCompact(max)}`;
  if (max != null) return `${formatInrCompact(max)}`;
  if (min != null) return `${formatInrCompact(min)}+`;
  return 'stated';
}

export interface EnquiryBudgetDisparityOpts {
  contactName: string | null | undefined;
  prefs: ExtractedPreferences;
  enquiredProperty: Property;
  leadPortal?: string | null;
  /** True when the thread's recent bot messages already referenced the listing */
  hasPriorListingDetails?: boolean;
}

function leadPortalLabel(leadPortal: string | null | undefined): string | null {
  const portal = (leadPortal || '').toLowerCase();
  if (portal.includes('housing')) return 'Housing.com';
  if (portal.includes('magicbricks')) return 'MagicBricks';
  if (portal.includes('99acres')) return '99acres';
  return null;
}

function wantsResidential(prefs: ExtractedPreferences): boolean {
  if (prefs.property_categories.some((category) => category !== 'residential'))
    return false;
  return !prefs.property_types.some(
    (type) =>
      !CATEGORY_SUBTYPES.Residential.includes(type) &&
      (CATEGORY_SUBTYPES.Commercial.includes(type) ||
        CATEGORY_SUBTYPES.Agricultural.includes(type))
  );
}

function joinAreas(areas: string[]): string {
  if (areas.length <= 1) return areas[0] || '';
  if (areas.length === 2) return `${areas[0]} and ${areas[1]}`;
  return `${areas.slice(0, -1).join(', ')}, and ${areas[areas.length - 1]}`;
}

export function buildEnquiryBudgetDisparityReply(
  opts: EnquiryBudgetDisparityOpts
): string {
  const name = firstName(opts.contactName);
  const prop = opts.enquiredProperty;
  const portal = leadPortalLabel(opts.leadPortal);
  const onPortal = portal ? ` on ${portal}` : '';

  const propLoc =
    (prop.location || prop.sublocality || '').trim() || 'the area';
  const rawLand = prop.land_area ? Number(prop.land_area) : null;
  const landUnit = (prop.land_area_unit || 'sqft').toLowerCase().includes('sq')
    ? 'sq.ft'
    : prop.land_area_unit || 'sq.ft';
  const propArea =
    rawLand && rawLand > 0
      ? `${rawLand.toLocaleString('en-IN')} ${landUnit}`
      : prop.area_sqft && Number(prop.area_sqft) > 0
        ? `${Number(prop.area_sqft).toLocaleString('en-IN')} sq.ft`
        : '';

  const propPriceNum = Number(prop.price || 0);
  const priceBracket =
    propPriceNum >= 10_000_000
      ? `₹${Math.floor(propPriceNum / 10_000_000)}+ Cr`
      : propPriceNum >= 100_000
        ? `₹${Math.floor(propPriceNum / 100_000)}+ L`
        : '';

  const budgetFormatted = formatDirectBudget(opts.prefs);

  const intro = opts.hasPriorListingDetails
    ? `Hi ${name}, the details above are for the specific ${propLoc} property you inquired about${onPortal}.`
    : `Hi ${name}, your initial inquiry was for the specific ${propLoc} property${onPortal}.`;

  if (!wantsResidential(opts.prefs)) {
    const brief = [
      typeAndSize(opts.prefs),
      opts.prefs.areas.length ? `in ${joinAreas(opts.prefs.areas)}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return [
      intro,
      '',
      `${priceBracket ? `It is in the ${priceBracket} bracket` : 'It is priced'}, above your ${budgetFormatted} budget, so I have noted what you want instead: ${brief} within ${budgetFormatted}.`,
      '',
      'Nothing in our live inventory fits that right now. The moment a matching listing arrives you will hear from us right here, and our team will reach out with anything close.',
    ].join('\n');
  }

  const propLocLower = propLoc.toLowerCase();
  const otherAreas = (opts.prefs.areas || []).filter(
    (a) =>
      !propLocLower.includes(a.toLowerCase()) &&
      !a.toLowerCase().includes(propLocLower)
  );

  const specSummary = [
    propArea ? `${propArea} plot` : 'property',
    `in ${propLoc}`,
    priceBracket ? `is in the ${priceBracket} bracket` : '',
  ]
    .filter(Boolean)
    .join(' ');

  let middle = '';
  let closing = '';

  if (otherAreas.length > 0) {
    middle = `As a ${specSummary}, for your ${budgetFormatted} budget, we MAY have great residential options (2/3 BHK apartments and independent floors) in ${joinAreas(otherAreas)}.`;
    closing = `Are you looking for an independent house/plot or an apartment in those areas? Let me know and I'll share the options within ${budgetFormatted}.`;
  } else {
    middle = `As a ${specSummary}, for your ${budgetFormatted} budget in ${propLoc}, options are typically 2/3 BHK apartments rather than large independent plots.`;
    closing = `Are you looking for an independent house/plot or an apartment? Let me know and I'll share the options within ${budgetFormatted}.`;
  }

  return [intro, '', middle, '', closing].join('\n');
}

/**
 * The bridge reply for a lead whose stated budget sits well under the
 * listing they enquired about, or null when there is no such gap or the
 * thread already carries this exact reply.
 */
export function enquiryBudgetDisparityReply(
  prefs: ExtractedPreferences,
  contactName: string | null | undefined,
  enquiredContext:
    { property: Property; leadPortal?: string | null } | null | undefined,
  recentBotTexts: (string | null)[]
): string | null {
  const property = enquiredContext?.property;
  if (
    !property?.price ||
    !prefs.budget_max ||
    Number(property.price) < Number(prefs.budget_max) * 1.25
  )
    return null;

  const propCode = (property.property_code || '').trim();
  const propTitle = (property.title || '').trim();
  const hasPriorListingDetails = recentBotTexts.some(
    (t) =>
      !!t &&
      !t.includes(ENQUIRY_ACK_PROMISE) &&
      ((!!propCode && t.includes(propCode)) ||
        (!!propTitle && t.includes(propTitle.slice(0, 25))))
  );
  const reply = buildEnquiryBudgetDisparityReply({
    contactName,
    prefs,
    enquiredProperty: property,
    leadPortal: enquiredContext?.leadPortal,
    hasPriorListingDetails,
  });
  return recentBotTexts.includes(reply) ? null : reply;
}

/** Human label for what the contact said they want. */
/**
 * Human label for what the contact said they want.
 *
 * Taxonomy values are written for a dropdown, not for a sentence:
 * "Residential Land/ Plot" lowercased lands in a reply as "noted:
 * residential land/ plot", stray space and all. Tidy the separator so
 * the text reads like something a person typed.
 */
function typeLabel(prefs: ExtractedPreferences): string {
  const specific = prefs.property_types[0];
  if (specific) {
    const label = specific.toLowerCase().replace(/\s*\/\s*/g, '/');
    return /^(commercial|residential|industrial|agricultural)$/.test(label)
      ? `${label} property`
      : label;
  }
  const category = prefs.property_categories[0];
  return category ? `${category} property` : 'property';
}

const AREA_PLACEHOLDER_PATTERN =
  /^(any|anywhere|all|not specific|no preference|flexible)\b/i;

export function namedLocality(
  areas: (string | null | undefined)[]
): string | null {
  const stated = areas.filter((area): area is string => !!area?.trim());
  if (stated.some((area) => AREA_PLACEHOLDER_PATTERN.test(area.trim())))
    return null;
  return stated.find((area) => !canonicalBengaluruZone(area)) ?? null;
}

export function shortlistOutsideLocality(
  areas: (string | null | undefined)[],
  matches: RankedPropertyMatch[]
): string | null {
  const locality = namedLocality(areas);
  if (!locality) return null;
  const shown = matches.slice(0, MAX_MATCHES_SENT);
  if (shown.length === 0) return null;
  if (shown.some((m) => m.details.named_area === 'match')) return null;
  const nearby = shown.every(
    (m) => m.details.location === 'match' && m.details.project !== 'match'
  );
  return nearby ? locality : null;
}

export function nearbyMatchesOpening(
  contactName: string | null | undefined,
  areas: (string | null | undefined)[],
  matches: RankedPropertyMatch[]
): string | null {
  const outside = shortlistOutsideLocality(areas, matches);
  if (!outside) return null;
  const count = Math.min(matches.length, MAX_MATCHES_SENT);
  return count === 1
    ? `Thanks ${firstName(contactName)} — nothing new in ${outside} itself right now, but here's one close by 👇`
    : `Thanks ${firstName(contactName)} — nothing new in ${outside} itself right now, but here are ${count} close by 👇`;
}

function qualifiedMatchesOpening(
  contactName: string | null | undefined,
  prefs: ExtractedPreferences,
  count: number,
  outsideLocality: string | null = null
): string {
  const deal =
    prefs.listing_types.length === 1
      ? prefs.listing_types[0] === 'Sale'
        ? ' for sale'
        : prefs.listing_types[0] === 'Rent'
          ? ' for rent'
          : ''
      : '';
  if (outsideLocality) {
    return count === 1
      ? `Thanks ${firstName(contactName)} — nothing new in ${outsideLocality} itself right now, but here's one ${typeLabel(prefs)}${deal} close by 👇`
      : `Thanks ${firstName(contactName)} — nothing new in ${outsideLocality} itself right now, but here are ${count} ${typeLabel(prefs)} options${deal} close by 👇`;
  }
  return count === 1
    ? `Thanks ${firstName(contactName)} — here's one matching ${typeLabel(prefs)}${deal} 👇`
    : `Thanks ${firstName(contactName)} — here are ${count} matching ${typeLabel(prefs)} options${deal} 👇`;
}

export function buildBriefUnchangedReply(
  contactName: string | null | undefined
): string {
  return `Noted ${firstName(contactName)} 👍 — your brief stands as above, and you'll hear from us the moment a matching listing arrives.`;
}

export function buildQualifierQuestion(
  field: QualifierField,
  prefs: ExtractedPreferences,
  areaSuggestions: string[] = []
): string {
  if (field === 'type') {
    return 'Got it 👍 What kind of property are you looking for — land/plot, apartment, villa, or commercial?';
  }

  if (field === 'intent') {
    return `Got it — ${knownBrief(prefs)}. Are you looking to buy or to rent?`;
  }

  if (field === 'budget') {
    if (
      prefs.listing_types.includes('Sale') &&
      !prefs.listing_types.includes('Rent')
    ) {
      return `Certainly — I've understood you're looking for ${typeAndSize(prefs)} for purchase, not rent. What budget range are you working with?`;
    }
    if (
      prefs.listing_types.includes('Rent') &&
      !prefs.listing_types.includes('Sale')
    ) {
      return `Noted — you're looking for ${typeAndSize(prefs)} to rent. What monthly rent budget are you working with?`;
    }
    return `Noted — ${typeAndSize(prefs)}. What budget range are you working with?`;
  }

  const known = knownBrief(prefs);
  const areas = areaSuggestions.slice(0, MAX_AREA_SUGGESTIONS);
  const hint = areas.length
    ? ` We have options in ${areas.join(', ')} — or tell me the area you prefer.`
    : '';
  return `Perfect — ${known}. Which area are you looking at?${hint} You can also say CBD, ORR, PBD East, South or North Bengaluru.`;
}

/**
 * The same rung, asked as a postscript to a shortlist rather than as
 * the whole turn. Short-circuiting to matches skips questions but must
 * not abandon them — we still want the budget. The full versions open
 * with a greeting ("Got it 👍", "Noted —"), which trailing three
 * listings reads as though the bot forgot it had just spoken.
 */
export function buildFollowUpQuestion(field: QualifierField): string {
  if (field === 'type') {
    return "One thing — land/plot, apartment, villa or commercial? I'll narrow these down.";
  }
  if (field === 'intent') {
    return "One thing — are you looking to buy or to rent? I'll only send that half.";
  }
  if (field === 'budget') {
    return "One thing — what budget are you working with? I'll narrow these down.";
  }
  return 'One thing — which area suits you best? You can name a locality or a market zone such as CBD, ORR, PBD East, South or North Bengaluru.';
}

export function buildWidenSearchQuestion(field: QualifierField): string {
  if (field === 'type') {
    return 'What kind of property are you looking for — land/plot, apartment, villa or commercial?';
  }
  if (field === 'intent') {
    return 'Are you looking to buy or to rent?';
  }
  if (field === 'budget') {
    return "What budget are you working with? I'll widen the search to everything within it.";
  }
  return "Which area suits you best? I'll search there as well.";
}

/**
 * The numbered listing blocks alone, capped to the shortlist size.
 * Shared with the preference-tap reply so a lead who taps the button
 * and a lead who types their requirement see inventory formatted the
 * same way.
 */
export function buildListingLines(
  contactName: string | null | undefined,
  matches: RankedPropertyMatch[],
  /** The account's showcase ORIGIN — accountShowcaseOrigin(), not the
   *  raw site URL and not the base, which carries `?ref=<uuid>` for an
   *  account with no subdomain. The listing link is the only thing in
   *  this message a lead can act on: the brokerage's own domain and
   *  its property code are what make it read as theirs rather than as
   *  a tracker. */
  baseUrl: string,
  contactId: string
): string[] {
  // accountShowcaseOrigin() returns a bare origin, so the path has to
  // be closed here or the link goes out as `https://host?property_id=`.
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const shown = matches.slice(0, MAX_MATCHES_SENT);
  // "1." in front of the only listing there is announces a list that
  // never arrives; the closing line asks about "these" for the same
  // reason. One listing is a listing.
  const numbered = shown.length > 1;
  return shown.map((m, i) => {
    // Skips the greeting AND the brokerage: this is a free-form list
    // inside a message the bot already signed, so repeating the name on
    // every line would read like a form letter.
    const [, , title, specs, location] = buildPropertyAlertParams(
      contactName,
      m.property
    );
    return [
      numbered ? `*${i + 1}. ${title}*` : `*${title}*`,
      specs,
      `📍 ${location}`,
      `${propertyShowcaseUrl(base, m.property)}&v=${encodeURIComponent(contactId)}`,
    ].join('\n');
  });
}

export function buildMatchesReply(
  contactName: string | null | undefined,
  matches: RankedPropertyMatch[],
  baseUrl: string,
  contactId: string,
  /** Appended when listings went out before the ladder was finished. */
  followUp?: string | null,
  opening?: string | null
): string {
  const shown = matches.slice(0, MAX_MATCHES_SENT);
  const listings = buildListingLines(contactName, matches, baseUrl, contactId);

  const lead =
    opening ??
    (shown.length === 1
      ? `Thanks ${firstName(contactName)} — here's one that fits 👇`
      : `Thanks ${firstName(contactName)} — here ${shown.length === 2 ? 'are 2' : `are ${shown.length}`} that fit 👇`);

  return [
    lead,
    '',
    listings.join('\n\n'),
    '',
    shown.length === 1
      ? "Want photos or a site visit? Just say the word and I'll set it up."
      : "Want photos or a site visit for any of these? Reply with the number and I'll set it up.",
    ...(followUp ? ['', followUp] : []),
  ].join('\n');
}

export function buildMoreListingsOpening(
  contactName: string | null | undefined,
  count: number
): string {
  return count === 1
    ? `Sure ${firstName(contactName)} — here's one more 👇`
    : `Sure ${firstName(contactName)} — here are ${count} more 👇`;
}

export function buildNoMoreListingsReply(
  contactName: string | null | undefined
): string {
  return (
    `That's everything that fits right now, ${firstName(contactName)} — ` +
    "new listings come in every week, and the moment one matches you'll hear from us right here."
  );
}

export function buildNoMatchReply(
  contactName: string | null | undefined,
  prefs: ExtractedPreferences
): string {
  const summary = [typeLabel(prefs), formatBudget(prefs), prefs.areas[0]]
    .filter(Boolean)
    .join(', ');
  return (
    `Thanks ${firstName(contactName)} — noted: ${summary}. ` +
    'Nothing in our live inventory matches that exactly right now, but we get new listings in every week. ' +
    'One of our team will call you shortly with the closest options.'
  );
}

/**
 * True when every listing this reply would show already went out in the
 * thread's recent bot messages. A lead who answers a shortlist with
 * feedback the matcher has no facet for ("looking for lesser
 * dimensions") re-ranks to the identical set — and was re-sent the same
 * listing as "one that fits", four minutes after implicitly rejecting
 * it. Matched on the title because that is the one line of a listing
 * block that appears verbatim in every send.
 */
export function shortlistAlreadySent(
  matches: RankedPropertyMatch[],
  recentBotTexts: (string | null)[]
): boolean {
  const shown = matches.slice(0, MAX_MATCHES_SENT);
  if (shown.length === 0) return false;
  return shown.every((m) => {
    const title = (m.property.title || '').trim();
    if (!title) return false;
    return recentBotTexts.some((t) => !!t && t.includes(title));
  });
}

/** The reply when the brief moved but the shortlist did not: file the
 *  update and keep the conversation going without repeating listings
 *  the lead is already looking at. */
export function buildShortlistStandsReply(
  contactName: string | null | undefined,
  laddered: QualifierField | null
): string {
  const noted = `Noted, ${firstName(contactName)} — I've updated your brief.`;
  if (laddered) return `${noted} ${buildFollowUpQuestion(laddered)}`;
  return `${noted} Those are still the closest live fits — the moment a new listing matches, you'll hear from us right here.`;
}

export interface QualificationOutcome {
  /** The rung being asked, or null when the reply carries listings. */
  missing: QualifierField | null;
  /** Exactly the text the lead receives. */
  reply: string;
  /** The listings this reply actually shows, for the share ledger —
   *  empty when it asks a question or acknowledges a shortlist that
   *  already went out. What was sent has to be recorded where it was
   *  decided, or the next send has no way to know. */
  sentPropertyIds: string[];
}

/**
 * The reply decision, given everything already gathered. The production
 * handler and the dev simulator both go through here, so what the
 * simulator prints is what a lead would actually be sent.
 */
export function buildQualificationReply(
  prefs: ExtractedPreferences,
  contactName: string | null | undefined,
  matches: RankedPropertyMatch[],
  areaSuggestions: string[],
  baseUrl: string,
  contactId: string,
  /** Rungs this thread has already put to the lead — see nextQualifier. */
  asked: QualifierField[] = [],
  /** The thread's recent bot messages, so a shortlist that already went
   *  out is acknowledged rather than re-sent verbatim. */
  recentBotTexts: (string | null)[] = [],
  enquiredContext?: {
    property: Property;
    leadPortal?: string | null;
  } | null
): QualificationOutcome {
  const laddered = nextQualifier(prefs, asked);
  const shortCircuit = shouldSendMatchesNow(prefs, matches.length);
  const missing = shortCircuit ? null : laddered;

  if (missing) {
    return {
      missing,
      reply: buildQualifierQuestion(missing, prefs, areaSuggestions),
      sentPropertyIds: [],
    };
  }
  if (matches.length && shortlistAlreadySent(matches, recentBotTexts)) {
    return {
      missing: null,
      reply: buildShortlistStandsReply(
        contactName,
        shortCircuit && laddered ? laddered : null
      ),
      sentPropertyIds: [],
    };
  }
  if (matches.length) {
    return {
      missing: null,
      reply: buildMatchesReply(
        contactName,
        matches,
        baseUrl,
        contactId,
        // Only when the listings jumped the queue: a ladder that
        // finished on its own has nothing left to ask.
        shortCircuit && laddered ? buildFollowUpQuestion(laddered) : null,
        qualifiedMatchesOpening(
          contactName,
          prefs,
          Math.min(matches.length, MAX_MATCHES_SENT),
          shortlistOutsideLocality(prefs.areas, matches)
        )
      ),
      sentPropertyIds: matches
        .slice(0, MAX_MATCHES_SENT)
        .map((m) => m.property.id),
    };
  }

  const disparityReply = enquiryBudgetDisparityReply(
    prefs,
    contactName,
    enquiredContext,
    recentBotTexts
  );
  if (disparityReply) {
    return { missing: null, reply: disparityReply, sentPropertyIds: [] };
  }

  return {
    missing: null,
    reply: buildNoMatchReply(contactName, prefs),
    sentPropertyIds: [],
  };
}

/**
 * A list field as a comparable set of values.
 *
 * Gemini returns the same facts tokenised differently between runs. One
 * lead's stored areas were ["Block 4th Sir M Vishweshwaraiah Layout",
 * "Bangalore"]; re-extracting the unchanged brief returned the pair
 * joined into a single comma-separated string. Nothing had changed, but
 * an element-wise comparison read it as new information, so a lead who
 * had typed "Call me" was answered with the next qualifier.
 *
 * Splitting on the comma is a comparison decision and nothing else —
 * this value is never stored, and no enum member contains one.
 */
function comparableList(vals: string[]): string[] {
  const parts = (vals || []).flatMap((v) => String(v ?? '').split(','));
  const cleaned = parts
    .map((p) => p.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean);
  return [...new Set(cleaned)].sort();
}

/**
 * Comparable form of the fields the ladder and the matcher read, so a
 * re-extraction that changed nothing can be told apart from one that
 * learned something new.
 */
export function preferenceSignature(prefs: ExtractedPreferences): string {
  return JSON.stringify([
    comparableList(prefs.property_types),
    comparableList(prefs.property_categories),
    prefs.bhk_min,
    prefs.bhk_max,
    prefs.budget_min,
    prefs.budget_max,
    prefs.land_area_min_sqft,
    prefs.land_area_max_sqft,
    comparableList(prefs.areas),
    comparableList(prefs.excluded_areas),
    comparableList(prefs.projects),
    prefs.min_roi,
    prefs.requires_tenanted,
    comparableList(prefs.facing),
    comparableList(prefs.towers),
    prefs.floor_min,
    prefs.floor_max,
    comparableList(prefs.listing_types),
  ]);
}

/**
 * The extraction, as candidates the learning framework can police.
 * Field names are the contact columns themselves — fields.ts owns
 * which of them are writable, and what happens when they change.
 */
export function preferenceFacts(
  prefs: ExtractedPreferences,
  /** Tag names already on the contact. A suggestion matching one is
   *  not a proposal, it is already done. */
  attachedTagNames: (string | null | undefined)[] = [],
  /** The lead's message stated where they want to buy — see
   *  restatedAreas. Their areas then replace the saved list, and the
   *  areas_of_interest list too when it holds any (matching reads both,
   *  and a portal requirement fills it with an older answer). */
  opts: { areasRestated?: boolean; replaceAreasOfInterest?: boolean } = {}
): { field: string; value: unknown; replaces?: boolean }[] {
  const facts: { field: string; value: unknown; replaces?: boolean }[] = [
    { field: 'pref_property_types', value: prefs.property_types },
    { field: 'pref_property_categories', value: prefs.property_categories },
    { field: 'pref_bhk_min', value: prefs.bhk_min },
    { field: 'pref_bhk_max', value: prefs.bhk_max },
    { field: 'pref_budget_min', value: prefs.budget_min },
    { field: 'pref_budget_max', value: prefs.budget_max },
    { field: 'pref_land_area_min_sqft', value: prefs.land_area_min_sqft },
    { field: 'pref_land_area_max_sqft', value: prefs.land_area_max_sqft },
    {
      field: 'pref_areas',
      value: prefs.areas,
      ...(opts.areasRestated && prefs.areas.length > 0
        ? { replaces: true }
        : {}),
    },
    ...(opts.areasRestated &&
    opts.replaceAreasOfInterest &&
    prefs.areas.length > 0
      ? [{ field: 'areas_of_interest', value: prefs.areas, replaces: true }]
      : []),
    { field: 'pref_excluded_areas', value: prefs.excluded_areas },
    { field: 'pref_projects', value: prefs.projects },
    { field: 'pref_listing_types', value: prefs.listing_types },
    { field: 'pref_min_roi', value: prefs.min_roi },
    { field: 'pref_requires_tenanted', value: prefs.requires_tenanted },
    { field: 'pref_facing', value: prefs.facing },
    { field: 'pref_towers', value: prefs.towers },
    { field: 'pref_floor_min', value: prefs.floor_min },
    { field: 'pref_floor_max', value: prefs.floor_max },
    { field: 'pref_suggested_tags', value: prefs.suggested_tags },
  ];

  if (prefs.budget_min != null || prefs.budget_max != null) {
    facts.push({ field: 'no_budget', value: false });
  }

  // Tags the buyer's own words earned but nobody has attached. Only
  // the unattached ones travel: proposing a tag the contact already
  // carries is a queue item that resolves to nothing.
  const unattached = visibleTagSuggestions(
    prefs.suggested_tags,
    attachedTagNames
  );
  if (unattached.length > 0) {
    facts.push({ field: 'tags', value: unattached });
  }

  return facts;
}

/**
 * The lead confirmed, in their own words, the maximum the portal
 * webhook seeded from their enquiry. pref_budget_max does not move, so
 * nothing else marks the change: without this the budget they stated
 * would still read as the enquiry's floorless ceiling.
 */
async function clearBudgetAnchor(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  contactId: string
): Promise<void> {
  const { error } = await db
    .from('contacts')
    .update({ pref_budget_anchor: null })
    .eq('id', contactId)
    .eq('account_id', accountId);
  if (error) {
    console.error('[buyer-qualification] budget anchor clear failed:', error);
  }
}

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Does the message add this area rather than move to it? "Whitefield
 * too", "Whitefield works too", "Hebbal is also fine", "Also, Whitefield",
 * "along with Hebbal".
 * The marker has to sit against the area: "HSR is too expensive" is a
 * complaint about HSR, not an addition.
 */
function addsArea(text: string, area: string): boolean {
  const name = escapeRegExp(area.trim());
  if (!name) return false;
  const trailing = new RegExp(
    `\\b${name}\\b[\\s,]*(?:(?:is|are|works|would|will|be|fine|ok|okay|good|great|suits|me|for)\\s+){0,3}(?:too|also|as well)\\b(?!\\s+(?:expensive|costly|far|small|big|much|many|high|low|crowded|congested|old|pricey))`,
    'i'
  );
  const leading = new RegExp(
    `\\b(?:also|additionally|plus|in addition to|along with|apart from)\\b[\\s,:]*(?:[a-z]+\\s+){0,3}${name}\\b`,
    'i'
  );
  return trailing.test(text) || leading.test(text);
}

/** Does either stored area column disagree with a restated list? */
function storedAreasDiffer(
  contact: Contact,
  restated: string[] | null
): boolean {
  return (
    restated !== null &&
    [contact.pref_areas, contact.areas_of_interest].some(
      (stored) => (stored?.length ?? 0) > 0 && valuesDiffer(stored, restated)
    )
  );
}

/**
 * The areas this message states as where the lead wants to buy, or null
 * when it states none. A reply the ladder resolved to one locality is
 * that locality; otherwise it is the extracted areas the message itself
 * names. Those stand as the whole list — the extraction reads the whole
 * requirement history, and an area the lead never named this turn (the
 * locality of the listing a portal enquiry was about, an older answer)
 * is replaced rather than kept. Without this a lead who enquired about a
 * Koramangala listing and answered "I'm looking near Horamavu" was sent
 * Koramangala houses. A message that adds an area ("Hebbal also") is
 * not a restatement, even when it resolves to one locality, so nothing
 * is dropped, whether the area it names is new or already saved. The
 * marker has to sit against the area (addsArea): "HSR is too
 * expensive, near Horamavu" moves away from HSR, it does not add to it.
 */
export function restatedAreas(
  text: string,
  areas: string[],
  resolvedLocation: string | null
): string[] | null {
  const candidates = resolvedLocation ? [...areas, resolvedLocation] : areas;
  if (candidates.some((area) => addsArea(text, area))) return null;
  if (resolvedLocation) return [resolvedLocation];
  const named = areas.filter(
    (area) => area.trim() && textNamesLocality(text, area)
  );
  return named.length > 0 ? named : null;
}

/** Preferences already on the contact row, in extraction shape. */
/**
 * The ladder over a saved contact rather than an extraction. Two
 * things the raw prefs mapping cannot see: "no fixed budget"
 * (contacts.no_budget) is an answered budget rung, not a missing one,
 * and agent-entered areas_of_interest satisfy location just as well
 * as extracted pref_areas.
 */
export function nextQualifierForContact(
  contact: Contact,
  opts: { defaultBuying?: boolean } = {}
): QualifierField | null {
  const source = resolveRequirementSource(contact);
  const prefs = prefsFromContact(source);
  if (prefs.areas.length === 0 && (source.areas_of_interest?.length ?? 0) > 0) {
    prefs.areas = source.areas_of_interest as string[];
  }
  if (opts.defaultBuying && prefs.listing_types.length === 0) {
    prefs.listing_types = ['Sale'];
  }
  const missing = nextQualifier(prefs);
  if (missing !== 'budget' || !source.no_budget) return missing;
  return hasLocation(prefs) ? null : 'location';
}

export function prefsFromContact(contact: Contact): ExtractedPreferences {
  const source = resolveRequirementSource(contact);
  return {
    ...EMPTY_PREFERENCES,
    property_types: source.property_interests?.length
      ? source.property_interests
      : source.pref_property_types || [],
    property_categories: (source.pref_property_categories ||
      []) as ExtractedPreferences['property_categories'],
    bhk_min: source.pref_bhk_min ?? null,
    bhk_max: source.pref_bhk_max ?? null,
    budget_min: source.pref_budget_min ?? source.min_budget ?? null,
    budget_max: source.pref_budget_max ?? source.max_budget ?? null,
    budget_anchored:
      source.pref_budget_min == null &&
      source.min_budget == null &&
      source.max_budget == null &&
      isEnquiryBudgetAnchor(
        source.pref_budget_max != null ? Number(source.pref_budget_max) : null,
        source.pref_budget_anchor
      ),
    land_area_min_sqft: source.pref_land_area_min_sqft ?? null,
    land_area_max_sqft: source.pref_land_area_max_sqft ?? null,
    areas: source.areas_of_interest?.length
      ? source.areas_of_interest
      : source.pref_areas || [],
    excluded_areas: source.pref_excluded_areas || [],
    projects: source.projects_of_interest?.length
      ? source.projects_of_interest
      : source.pref_projects || [],
    min_roi: source.min_roi ?? source.pref_min_roi ?? null,
    requires_tenanted:
      source.requires_tenanted ?? source.pref_requires_tenanted ?? false,
    facing: source.pref_facing || [],
    towers: source.pref_towers || [],
    floor_min: source.pref_floor_min ?? null,
    floor_max: source.pref_floor_max ?? null,
    listing_types: (source.pref_listing_types ||
      []) as ExtractedPreferences['listing_types'],
    suggested_tags: source.pref_suggested_tags || [],
  };
}

const ALSO_FINE = /\b(?:also|as well)\b|\btoo\s*[.!]*\s*$/i;
const REJECTS_FIGURE =
  /\btoo\s+(?:much|high|costly|expensive|low|less)\b|\bnot\b|n['’]t\b|\b(?:costly|expensive)\b/i;

function mergeBudgetBand(
  extracted: ExtractedPreferences,
  known: ExtractedPreferences,
  currentText = ''
): Pick<ExtractedPreferences, 'budget_min' | 'budget_max'> {
  const min = extracted.budget_min ?? known.budget_min;
  const max = extracted.budget_max ?? known.budget_max;
  if (min == null || max == null) return { budget_min: min, budget_max: max };
  const widens =
    ALSO_FINE.test(currentText) &&
    !REJECTS_FIGURE.test(currentText) &&
    statesBudget(currentText);
  if (
    extracted.budget_min != null &&
    extracted.budget_max == null &&
    max <= min
  )
    return {
      budget_min: widens ? known.budget_min : min,
      budget_max: null,
    };
  if (extracted.budget_max != null && extracted.budget_min == null && max < min)
    return {
      budget_min: null,
      budget_max: widens ? known.budget_max : max,
    };
  return { budget_min: min, budget_max: max };
}

const BAND_COLUMNS = [
  ['pref_budget_min', 'budget_min'],
  ['pref_budget_max', 'budget_max'],
  ['pref_land_area_min_sqft', 'land_area_min_sqft'],
  ['pref_land_area_max_sqft', 'land_area_max_sqft'],
] as const;

/** A learned fact can only set a value, so a bound the lead's newer
 *  words crossed is cleared here or it is read back on the next turn. */
export function clearedBandColumns(
  stored: ExtractedPreferences,
  prefs: ExtractedPreferences
): Record<string, null> {
  const cleared: Record<string, null> = {};
  for (const [column, key] of BAND_COLUMNS) {
    if (stored[key] != null && prefs[key] == null) cleared[column] = null;
  }
  if ('pref_budget_max' in cleared) cleared.pref_budget_anchor = null;
  return cleared;
}

export function mergeKnownPreferences(
  extracted: ExtractedPreferences,
  known: ExtractedPreferences,
  currentText = ''
): ExtractedPreferences {
  const arrayOrKnown = <T>(values: T[], fallback: T[]): T[] =>
    values.length ? values : fallback;
  let sizeMin = extracted.land_area_min_sqft ?? known.land_area_min_sqft;
  let sizeMax = extracted.land_area_max_sqft ?? known.land_area_max_sqft;
  if (sizeMin != null && sizeMax != null) {
    if (
      extracted.land_area_min_sqft != null &&
      extracted.land_area_max_sqft == null &&
      sizeMax <= sizeMin
    )
      sizeMax = null;
    else if (
      extracted.land_area_max_sqft != null &&
      extracted.land_area_min_sqft == null &&
      sizeMax < sizeMin
    )
      sizeMin = null;
  }

  return {
    ...extracted,
    property_types: arrayOrKnown(
      extracted.property_types,
      known.property_types
    ),
    property_categories: arrayOrKnown(
      extracted.property_categories,
      known.property_categories
    ),
    bhk_min: extracted.bhk_min ?? known.bhk_min,
    bhk_max: extracted.bhk_max ?? known.bhk_max,
    ...mergeBudgetBand(extracted, known, currentText),
    land_area_min_sqft: sizeMin,
    land_area_max_sqft: sizeMax,
    areas: arrayOrKnown(extracted.areas, known.areas),
    excluded_areas: arrayOrKnown(
      extracted.excluded_areas,
      known.excluded_areas
    ),
    projects: arrayOrKnown(extracted.projects, known.projects),
    min_roi: extracted.min_roi ?? known.min_roi,
    requires_tenanted: extracted.requires_tenanted || known.requires_tenanted,
    facing: arrayOrKnown(extracted.facing, known.facing),
    towers: arrayOrKnown(extracted.towers, known.towers),
    floor_min:
      extracted.floor_min != null || extracted.floor_max != null
        ? extracted.floor_min
        : known.floor_min,
    floor_max:
      extracted.floor_min != null || extracted.floor_max != null
        ? extracted.floor_max
        : known.floor_max,
    listing_types: arrayOrKnown(extracted.listing_types, known.listing_types),
    suggested_tags: arrayOrKnown(
      extracted.suggested_tags,
      known.suggested_tags
    ),
  };
}

export function mergeCurrentTurnPreferences(
  extracted: ExtractedPreferences,
  known: ExtractedPreferences,
  currentText: string
): ExtractedPreferences {
  const merged = mergeKnownPreferences(extracted, known, currentText);
  const currentIntent = listingTypesFromCurrentTurn(currentText);
  return {
    ...merged,
    listing_types:
      currentIntent ??
      (known.listing_types.length > 0
        ? [...known.listing_types]
        : merged.listing_types),
  };
}

/**
 * Appends the new message to the contact's requirement brief unless it
 * is already there, so a repeated answer doesn't stack up.
 */
export function appendRequirement(
  existing: string | null | undefined,
  incoming: string
): string {
  const prev = (existing || '').trim();
  const next = incoming.trim();
  if (!next) return prev;
  if (prev.toLowerCase().includes(next.toLowerCase())) return prev;
  return prev ? `${prev}\n${next}` : next;
}

const MAX_BURST_LINES = 4;

type ThreadMessage = {
  sender_type?: string | null;
  content_text?: string | null;
};

export function burstOpenedByLadder(
  thread: ThreadMessage[],
  currentIndex = 0
): boolean {
  const opener = thread
    .slice(currentIndex + 1)
    .find((message) => message.sender_type !== 'customer');
  return (
    opener?.sender_type === 'bot' &&
    isQualifierQuestion(opener.content_text ?? null)
  );
}

export function statesIntentOnly(text: string): boolean {
  return (
    routeLeadMessage(text) === 'qualification' &&
    listingTypesFromCurrentTurn(text) !== null
  );
}

export function burstRequirements(
  thread: ThreadMessage[],
  current: string,
  currentIndex = 0
): string[] {
  const ladderPrompted = burstOpenedByLadder(thread, currentIndex);
  const burstLine = (message: ThreadMessage): string | null => {
    const text = message.content_text?.trim();
    if (!text) return null;
    return isBuyerRequirementMessage(text) ||
      (ladderPrompted && statesIntentOnly(text))
      ? splitRequirementSections(text)[0]
      : null;
  };
  const older: string[] = [];
  for (const message of thread.slice(
    currentIndex + 1,
    currentIndex + 1 + MAX_BURST_LINES
  )) {
    if (message.sender_type !== 'customer') break;
    const text = burstLine(message);
    if (text) older.unshift(text);
  }
  const newer: string[] = [];
  for (
    let i = currentIndex - 1;
    i >= Math.max(0, currentIndex - MAX_BURST_LINES);
    i--
  ) {
    if (thread[i].sender_type !== 'customer') break;
    const text = burstLine(thread[i]);
    if (text) newer.push(text);
  }
  return [...older, current, ...newer];
}

export function rebuildRequirements(
  existing: string | null | undefined,
  burst: string[]
): string {
  const burstKeys = new Set(burst.map((line) => line.trim().toLowerCase()));
  const base = (existing || '')
    .split('\n')
    .filter((line) => !burstKeys.has(line.trim().toLowerCase()))
    .join('\n');
  return burst.reduce(appendRequirement, base);
}

export function latestIntentTurn(burst: string[], fallback: string): string {
  return (
    [...burst]
      .reverse()
      .find((line) => listingTypesFromCurrentTurn(line) !== null) ?? fallback
  );
}

/**
 * Localities of live inventory, most common first — chips for the
 * location question so the buyer picks from what we can actually show.
 *
 * Exported for tests. Only sublocalities count: a listing with no
 * sublocality would otherwise contribute its city, and offering
 * "Koramangala, Bangalore, HSR Layout" to someone standing in Bangalore
 * is not a choice.
 */
export function tallyAreaSuggestions(
  rows: { sublocality?: string | null; city?: string | null }[]
): string[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const area = (row.sublocality || '').trim();
    if (!area) continue;
    if (area.toLowerCase() === (row.city || '').trim().toLowerCase()) continue;
    counts.set(area, (counts.get(area) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_AREA_SUGGESTIONS)
    .map(([area]) => area);
}

async function suggestAreas(accountId: string): Promise<string[]> {
  const { data } = await supabaseAdmin()
    .from('properties')
    .select('sublocality, city')
    .eq('account_id', accountId)
    .eq('is_published', true)
    .eq('status', 'Available')
    .limit(200);

  return tallyAreaSuggestions(data || []);
}

async function softBurn(accountId: string): Promise<void> {
  try {
    await burnCredits(
      accountId,
      'chatbot_auto_reply',
      AI_FEATURE_COSTS.chatbot_auto_reply,
      {
        hardBlock: false,
      }
    );
  } catch (err) {
    console.error('[buyer-qualification] credit burn failed (non-fatal):', err);
  }
}

const MAX_REQUIREMENT_PROFILES = 20;

/**
 * Files each further section of a sectioned brief as a requirement
 * profile of its own, so "COMMERCIAL: … 20cr-100 cr+" and "RESIDENTIAL:
 * … 10cr-100 cr+" are matched as the two searches they are rather than
 * one brief with one budget. A section already on file is not filed
 * twice.
 */
async function fileRequirementSections(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  contact: Contact,
  primary: string,
  sections: string[]
): Promise<void> {
  const existing = contact.requirement_profiles ?? [];
  const known = new Set([
    primary.toLowerCase(),
    ...existing.map((profile) => profile.raw_text.trim().toLowerCase()),
  ]);
  const added: ContactRequirementProfile[] = [];
  for (const section of sections) {
    if (known.has(section.toLowerCase())) continue;
    if (existing.length + added.length >= MAX_REQUIREMENT_PROFILES) break;
    known.add(section.toLowerCase());
    await softBurn(accountId);
    const preferences = await extractContactPreferences(section);
    if (!hasStructuredRequirement(preferences)) continue;
    added.push(
      createRequirementProfile({
        id: crypto.randomUUID(),
        rawText: section,
        source: 'personal_whatsapp',
        preferences,
      })
    );
  }
  if (added.length === 0) return;
  const { error } = await db
    .from('contacts')
    .update({
      requirement_profiles: [...existing, ...added],
      requirement_active: true,
    })
    .eq('id', contact.id)
    .eq('account_id', accountId);
  if (error) throw error;
}

async function reply(
  text: string,
  contactRecord: { phone: string },
  conversation: { id: string },
  accessToken: string,
  phoneNumberId: string
): Promise<void> {
  const sendRes = await sendTextMessage({
    phoneNumberId,
    accessToken,
    to: contactRecord.phone,
    text,
  });
  // Dynamic import: chatbot-engine also pulls in sharp (image upload),
  // which callers outside the WhatsApp webhook path (e.g. the outreach
  // follow-up cron) have no use for and no guarantee of a working
  // native binary for. Keep it out of their static bundle.
  const { saveBotMessage } = await import('@/lib/ai/chatbot-engine');
  await saveBotMessage(conversation.id, text, sendRes.messageId);
}

/**
 * True when the lead has already sent something after the message we
 * are processing.
 *
 * A lead thinking out loud sends a line at a time — "Land", then
 * "Commercial or Semi commercial" three seconds later. Each arrives as
 * its own webhook, so each was answered: the first with "Noted —
 * residential land/plot" (a guess off one word, and the wrong one) and
 * the second with "Noted — commercial land", both asking for the
 * budget. The lead had to read two questions to find one.
 *
 * The later message is the one that gets the reply, because by then the
 * brief holds both lines. The earlier one is still filed and still
 * learned from — only the answering is skipped.
 */
async function supersededByLaterMessage(
  db: ReturnType<typeof supabaseAdmin>,
  conversationId: string,
  metaMessageId: string | null | undefined
): Promise<boolean> {
  if (!metaMessageId) return false;

  const { data: current } = await db
    .from('messages')
    .select('id, created_at, ingest_seq')
    .eq('conversation_id', conversationId)
    .eq('message_id', metaMessageId)
    .maybeSingle();
  if (!current?.created_at) return false;

  const { count } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .or(
      laterSiblingFilter(
        current as { id: string; created_at: string; ingest_seq?: number }
      )
    );

  return (count ?? 0) > 0;
}

/**
 * Handles an inbound lead message that states what they are looking
 * for. Returns true when the message was consumed and answered.
 */
/** The pinned listing's size in canonical square feet — land area
 *  first, built-up as the fallback — or null when neither is on file. */
async function lastShownListingAreaSqft(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  propertyId: string | null | undefined
): Promise<number | null> {
  if (!propertyId) return null;
  const { data } = await db
    .from('properties')
    .select('land_area, land_area_unit, area_sqft')
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data) return null;
  const land = toSquareFeet(
    data.land_area as number | null,
    data.land_area_unit as string | null
  );
  if (land && land > 0) return land;
  const built = data.area_sqft != null ? Number(data.area_sqft) : null;
  return built && built > 0 ? built : null;
}

export function laterSiblingFilter(current: {
  id: string;
  created_at: string;
  ingest_seq?: number | string | null;
}): string {
  const at = `created_at.eq."${current.created_at}"`;
  const tie =
    current.ingest_seq != null
      ? `and(${at},ingest_seq.gt.${current.ingest_seq})`
      : `and(${at},or(ingest_seq.not.is.null,id.gt.${current.id}))`;
  return `created_at.gt."${current.created_at}",${tie}`;
}

export async function processBuyerQualificationMessage(
  contentText: string | null,
  contactRecord: { id: string; phone: string; name?: string | null },
  conversation: { id: string },
  accountId: string,
  accessToken: string,
  phoneNumberId: string,
  /** Enables the requirement playback card on a fully-qualified
   *  no-match; without it the plain-text fallback goes out. */
  configOwnerUserId?: string,
  /** The inbound message's WhatsApp id, so a line the lead has already
   *  followed up on is filed without being separately answered. */
  metaMessageId?: string | null
): Promise<boolean> {
  const text = contentText?.trim();
  if (!text) return false;

  // A callback, a listing named by number, and a request for photos are
  // all messages the ladder used to claim and answer with the next
  // rung — a lead who asked to be phoned got "what budget range are you
  // working with?", and a lead who asked for images got "what kind of
  // property are you looking for?".
  //
  // Standing down here rather than at the chatter guard below matters
  // three times over for each of them: the message is not filed as
  // their requirement, no extraction is paid for, and it falls through
  // to the handler that can actually answer it.
  //
  // The decision itself lives in lead-routing so the dev simulator
  // reaches the same verdict — it does not call this function, and for
  // a while it went on showing agents the ladder question for messages
  // production had already stopped sending it for.
  if (standsDownFromQualification(text)) return false;

  try {
    const db = supabaseAdmin();

    if (
      await detailsRequestForSharedListing(
        db,
        accountId,
        contactRecord.id,
        conversation.id,
        text,
        { messageId: metaMessageId }
      )
    )
      return false;

    const { data: config } = await db
      .from('whatsapp_config')
      .select('auto_qualify_leads')
      .eq('account_id', accountId)
      .maybeSingle();
    if (!config || config.auto_qualify_leads === false) return false;

    const { data: contactRow } = await db
      .from('contacts')
      .select('*, contact_notes(note_text), contact_tags(tags(name))')
      .eq('id', contactRecord.id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (!contactRow) return false;

    const contact = contactRow as Contact;
    if (!qualifiesForLadder(config, contact)) return false;

    // One read serves two gates. The latest outbound sender owns the
    // thread: a later bot reply resumes automation, while a later agent
    // reply keeps the bot listening without talking over the person.
    const { data: thread } = await db
      .from('messages')
      .select('sender_type, content_text, message_id')
      .eq('conversation_id', conversation.id)
      .order('created_at', { ascending: false })
      .order('ingest_seq', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(ASKED_WINDOW);
    const currentIndex = Math.max(
      0,
      metaMessageId
        ? (thread || []).findIndex((m) => m.message_id === metaMessageId)
        : 0
    );
    const recent = (thread || []).slice(0, RECENT_CONTEXT_WINDOW);
    const humanActive = humanOwnsQualificationThread(thread || []);

    // The same window doubles as the record of which listings already
    // went out, so a shortlist is never re-sent to a lead who is
    // answering it. What the ladder has already asked is read off the
    // whole thread, so a rung is never put twice.
    const recentBotTexts = recent
      .filter((m) => m.sender_type === 'bot')
      .map((m) => m.content_text as string | null);
    const asked = askedQualifiers(
      (thread || [])
        .filter((m) => m.sender_type === 'bot')
        .map((m) => m.content_text as string | null)
    );

    // Extraction and ranking take seconds, and a person who replied in
    // the meantime has put the bot on hold (INB-046). reply() sends
    // straight to Meta, past the dispatcher's own hold check, so the
    // hold is read again at each send.
    const agentTookOver = async (): Promise<boolean> => {
      if (!(await isBotPaused(db, accountId, conversation.id))) return false;
      void generateMatchEventForContact(db, accountId, contact.id).catch(
        (err) => {
          console.error('[buyer-qualification] radar event failed:', err);
        }
      );
      return true;
    };

    // "More site": nothing to file and nothing to ask — the next
    // listings this lead has not been sent, or an honest "that's all".
    const sendMoreListings = async (): Promise<boolean> => {
      if (humanActive) return false;
      if (await supersededByLaterMessage(db, conversation.id, metaMessageId))
        return true;
      const ranked = await rankPropertiesForContact(db, accountId, contact.id, {
        excludeAlreadySent: true,
        strictArea: true,
      });
      const baseUrl = await accountShowcaseOrigin(db, accountId);
      const [more, tookOver] = await Promise.all([
        sendableMatches(db, accountId, ranked),
        agentTookOver(),
      ]);
      if (tookOver) return false;
      const shown = more.slice(0, MAX_MATCHES_SENT);
      const moreReply = shown.length
        ? buildMatchesReply(
            contact.name,
            more,
            baseUrl,
            contact.id,
            null,
            buildMoreListingsOpening(contact.name, shown.length)
          )
        : buildNoMoreListingsReply(contact.name);
      await reply(
        moreReply,
        contactRecord,
        conversation,
        accessToken,
        phoneNumberId
      );
      if (shown.length > 0 && configOwnerUserId) {
        await logListingsSent(
          db,
          accountId,
          configOwnerUserId,
          contact.id,
          shown.map((m) => m.property.id)
        );
      }
      return true;
    };
    if (routeLeadMessage(text) === 'more_listings') return sendMoreListings();

    // A bare answer ("Devanahalli") carries no signal of its own — it
    // only means something because THE LADDER asked its question
    // directly before it. Any other bot question standing there is
    // somebody else's, and its answer belongs to them: a date given to
    // a journey check-in is not a buying requirement. Anything else
    // needs to look like a requirement on its own.
    const previous = (thread || [])[currentIndex + 1];
    const awaitingAnswer =
      (previous?.sender_type === 'bot' &&
        isQualifierQuestion(previous.content_text as string | null)) ||
      (statesIntentOnly(text) &&
        burstOpenedByLadder(thread || [], currentIndex));
    const storedPreferences = withImpliedIntent(prefsFromContact(contact));
    const zoneRefinement = canonicalBengaluruZone(
      localityReplyCore(text) || ''
    );
    const localityRefinement =
      !zoneRefinement && !awaitingAnswer && !carriesRequirementSignal(text)
        ? await inventoryLocalityReply(db, accountId, text, storedPreferences)
        : null;
    if (
      !awaitingAnswer &&
      !carriesRequirementSignal(text) &&
      !localityRefinement &&
      !zoneRefinement
    )
      return false;

    const resolvedLocation = zoneRefinement || localityRefinement;
    const sections = resolvedLocation ? [] : splitRequirementSections(text);
    const requirementTurn = resolvedLocation
      ? `Preferred location: ${resolvedLocation}`
      : sections[0];
    if (sections.length > 1) {
      await fileRequirementSections(
        db,
        accountId,
        contact,
        sections[0],
        sections.slice(1)
      ).catch((err) => {
        console.error('[buyer-qualification] section filing failed:', err);
      });
    }
    const burst = burstRequirements(
      thread || [],
      requirementTurn,
      currentIndex
    );
    const requirements = rebuildRequirements(contact.requirements, burst);
    const sourceText = buildPreferenceSourceText(
      requirements,
      contact.contact_notes
    );
    const hash = preferenceSourceHash(sourceText);

    // "Looking for lesser dimensions" states no figure the extraction
    // may file — it is relative to the listing the thread is pinned to.
    // Anchor the bound from that listing's own size, folded into the
    // extraction BEFORE the unchanged-signature early-out below, or the
    // message reads as chatter and earns silence.
    const sizeSignal = parseRelativeSizeSignal(text);
    const sizeAnchorSqft = sizeSignal
      ? await lastShownListingAreaSqft(
          db,
          accountId,
          contact.last_inquired_property_id
        )
      : null;

    let prefs = storedPreferences;
    if (hash !== contact.pref_source_hash) {
      await softBurn(accountId);
      // The anchor goes on after the merge with the saved brief: it
      // clears the bound it crosses, and a merge that ran afterwards
      // refilled that bound from the contact — storing 2,824–2,400
      // sq.ft., a band nothing can satisfy.
      const read = await extractContactPreferences(sourceText, requirements);
      let extracted = withImpliedIntent(
        applySizeAnchor(
          mergeCurrentTurnPreferences(
            read,
            prefs,
            latestIntentTurn(burst, text)
          ),
          sizeSignal,
          sizeAnchorSqft
        )
      );
      if (resolvedLocation) {
        extracted = { ...extracted, areas: [resolvedLocation] };
      }

      // The read before the saved brief is merged in: a maximum there
      // is one the lead wrote, never the enquiry's seed, which is not in
      // their text.
      if (
        contact.pref_budget_anchor != null &&
        read.budget_max != null &&
        Number(contact.pref_budget_anchor) === read.budget_max
      ) {
        await clearBudgetAnchor(db, accountId, contact.id);
      }

      const restated = restatedAreas(text, extracted.areas, resolvedLocation);
      if (restated) extracted = { ...extracted, areas: restated };

      // The message added nothing the contact didn't already say — it's
      // chatter ("ok", "call me"), not an answer. Don't file it as a
      // requirement and don't answer it; the agent owns this thread.
      if (
        !storedAreasDiffer(contact, restated) &&
        preferenceSignature(extracted) === preferenceSignature(prefs)
      )
        return asksForInventory(text) ? sendMoreListings() : false;

      prefs = extracted;

      // The registry-governed fields go through the framework, which
      // applies them (they are 'auto' — the ladder reads them back on
      // the very next message) and leaves an audit row per field that
      // actually moved. Before this, Gemini rewrote a contact's budget,
      // areas and projects on every inbound message with no record at
      // all: one mis-parse of "not more than 2cr" changed who that
      // buyer matched, and there was nothing to look at and nothing to
      // roll back to.
      // Joined in by the select above; Contact does not model the join
      // row, and neither does any other reader of it.
      const attachedTagNames = (
        (
          contact as unknown as {
            contact_tags?: { tags?: { name?: string | null } | null }[];
          }
        ).contact_tags ?? []
      ).map((t) => t.tags?.name);

      await recordLearnedFacts({
        db,
        accountId,
        entity: 'contact',
        entityId: contact.id,
        current: {
          ...(contact as unknown as Record<string, unknown>),
          tags: attachedTagNames.filter(Boolean),
        },
        facts: preferenceFacts(prefs, attachedTagNames, {
          areasRestated: restated !== null,
          replaceAreasOfInterest: (contact.areas_of_interest?.length ?? 0) > 0,
        }),
        evidence: text,
        source: 'lead_message',
        contactId: contact.id,
        conversationId: conversation.id,
      });

      // Bookkeeping only — every preference field now belongs to the
      // registry. The hash must be written even when nothing moved, or
      // the same text is re-extracted, and paid for, on every message.
      const { error: updateErr } = await db
        .from('contacts')
        .update({
          requirements,
          pref_source_hash: hash,
          pref_extracted_at: new Date().toISOString(),
          ...clearedBandColumns(storedPreferences, prefs),
        })
        .eq('id', contact.id)
        .eq('account_id', accountId);
      if (updateErr) throw updateErr;
    } else if (
      prefs.listing_types.length > 0 &&
      !(contact.pref_listing_types?.length ?? 0)
    ) {
      await recordLearnedFacts({
        db,
        accountId,
        entity: 'contact',
        entityId: contact.id,
        current: contact as unknown as Record<string, unknown>,
        facts: [{ field: 'pref_listing_types', value: prefs.listing_types }],
        evidence: text,
        source: 'lead_message',
        contactId: contact.id,
        conversationId: conversation.id,
      });
    }

    // The same message again leaves the source text, and so its hash,
    // unchanged, and the block above never re-reads it. A lead repeating
    // where they want to buy still restates it against the saved lists.
    if (hash === contact.pref_source_hash) {
      const restated = restatedAreas(text, prefs.areas, resolvedLocation);
      if (restated && storedAreasDiffer(contact, restated)) {
        prefs = { ...prefs, areas: restated };
        await recordLearnedFacts({
          db,
          accountId,
          entity: 'contact',
          entityId: contact.id,
          current: contact as unknown as Record<string, unknown>,
          facts: preferenceFacts(prefs, [], {
            areasRestated: true,
            replaceAreasOfInterest:
              (contact.areas_of_interest?.length ?? 0) > 0,
          }).filter(
            (fact) =>
              fact.field === 'pref_areas' || fact.field === 'areas_of_interest'
          ),
          evidence: text,
          source: 'lead_message',
          contactId: contact.id,
          conversationId: conversation.id,
        });
      }
    }

    // Learned and filed. The guard bites here, on the reply: the
    // thread is a human's, so we stand down rather than answer — but
    // Radar fires, so the agent picks it up already seeing what the
    // lead's updated brief now matches.
    if (humanActive) {
      void generateMatchEventForContact(db, accountId, contact.id).catch(
        (err) => {
          console.error('[buyer-qualification] radar event failed:', err);
        }
      );
      return false;
    }

    // Filed and learned from. The lead has since said more, so the
    // answer belongs to that message and not to this one.
    if (await supersededByLaterMessage(db, conversation.id, metaMessageId)) {
      return true;
    }

    // A named project earns a ranking run of its own, before any
    // question is asked — see shouldSendMatchesNow. Everything else
    // still waits for the ladder to finish, so an unqualified lead
    // never costs a scan of the account's inventory.
    const laddered = nextQualifier(prefs, asked);
    const matches =
      !laddered || hasProject(prefs)
        ? await rankPropertiesForContact(db, accountId, contact.id, {
            excludeAlreadySent: true,
            strictArea: true,
          })
        : [];
    const missing = shouldSendMatchesNow(prefs, matches.length)
      ? null
      : laddered;

    let enquiredProperty: Property | null = null;
    if (contact.last_inquired_property_id) {
      const { data } = await db
        .from('properties')
        .select('*')
        .eq('id', contact.last_inquired_property_id)
        .eq('account_id', accountId)
        .maybeSingle();
      enquiredProperty = isListingHidden(data)
        ? null
        : (data as Property | null);
    }

    const enquiredContext = enquiredProperty
      ? {
          property: enquiredProperty,
          leadPortal: contact.lead_portal || contact.source,
        }
      : null;
    const isBudgetDisparity =
      enquiryBudgetDisparityReply(
        prefs,
        contact.name,
        enquiredContext,
        recentBotTexts
      ) !== null;

    // Fully qualified, nothing fits: play the updated brief back with
    // one-tap corrections instead of "our team will call you", UNLESS
    // there is an enquiry-vs-budget disparity that warrants a direct
    // contextual bridge reply.
    if (
      !missing &&
      matches.length === 0 &&
      configOwnerUserId &&
      !isBudgetDisparity
    ) {
      const reviewContact = {
        ...contact,
        pref_property_types: prefs.property_types,
        pref_property_categories: prefs.property_categories,
        pref_bhk_min: prefs.bhk_min,
        pref_bhk_max: prefs.bhk_max,
        pref_budget_min: prefs.budget_min,
        pref_budget_max: prefs.budget_max,
        pref_land_area_min_sqft: prefs.land_area_min_sqft,
        pref_land_area_max_sqft: prefs.land_area_max_sqft,
        pref_areas: prefs.areas,
        pref_listing_types: prefs.listing_types,
      } as Contact;
      if (await agentTookOver()) return false;
      // The card is already the latest thing the lead sees, and the
      // brief it shows has not moved: acknowledge rather than repeat it.
      if (requirementReviewAlreadyShown(reviewContact, recentBotTexts)) {
        await reply(
          buildBriefUnchangedReply(contact.name),
          contactRecord,
          conversation,
          accessToken,
          phoneNumberId
        );
        return true;
      }
      const standingMatches = await rankPropertiesForContact(
        db,
        accountId,
        contact.id,
        { strictArea: true }
      );
      if (await agentTookOver()) return false;
      const reviewed = await sendRequirementReview({
        db,
        accountId,
        userId: configOwnerUserId,
        contactId: contact.id,
        conversationId: conversation.id,
        contact: reviewContact,
        standingMatches,
      });
      if (reviewed) return true;
    }

    const areas = missing === 'location' ? await suggestAreas(accountId) : [];
    const baseUrl = await accountShowcaseOrigin(db, accountId);
    const [sendable, tookOver] = await Promise.all([
      sendableListingIds(db, accountId, [
        ...matches.map((match) => match.property.id),
        ...(enquiredProperty ? [enquiredProperty.id] : []),
      ]),
      agentTookOver(),
    ]);
    if (tookOver) return false;
    const outcome = buildQualificationReply(
      prefs,
      contact.name,
      matches.filter((match) => sendable.has(match.property.id)),
      areas,
      baseUrl,
      contact.id,
      asked,
      recentBotTexts,
      enquiredContext && sendable.has(enquiredContext.property.id)
        ? enquiredContext
        : null
    );

    await reply(
      outcome.reply,
      contactRecord,
      conversation,
      accessToken,
      phoneNumberId
    );

    if (
      outcome.sentPropertyIds.length > 0 &&
      configOwnerUserId &&
      !(await isBotPaused(db, accountId, conversation.id))
    ) {
      try {
        const stillSendable = await sendableListingIds(
          db,
          accountId,
          outcome.sentPropertyIds
        );
        const consentAsk = await claimBuyerConsentAsk(
          db,
          accountId,
          contact,
          null,
          stillSendable.size
        );
        if (consentAsk) {
          await reply(
            consentAsk,
            contactRecord,
            conversation,
            accessToken,
            phoneNumberId
          );
        }
      } catch (err) {
        console.error('[buyer-qualification] consent ask failed:', err);
      }
    }

    // What went out is recorded where it was decided, so a later
    // shortlist — days or weeks on, past any message window — knows
    // this lead has already seen these.
    if (configOwnerUserId) {
      await logListingsSent(
        db,
        accountId,
        configOwnerUserId,
        contact.id,
        outcome.sentPropertyIds
      );
    }

    // Surface the same matches on Match Radar so the agent picks the
    // thread up already knowing what the lead was shown. Only when
    // listings actually went out — a lead who was asked a question is
    // not a Radar event.
    if (!outcome.missing) {
      void generateMatchEventForContact(db, accountId, contact.id).catch(
        (err) => {
          console.error('[buyer-qualification] radar event failed:', err);
        }
      );
    }

    return true;
  } catch (err) {
    console.error(
      '[buyer-qualification] failed, leaving lead to an agent:',
      err
    );
    return false;
  }
}
