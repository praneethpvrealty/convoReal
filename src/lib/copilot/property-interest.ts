import {
  entityHref,
  propertyCodeFromMessage,
  type EntityReference,
} from './entities';
import {
  hasSearchCriteria,
  looksLikeNonSearchRequest,
  parseContactSearchQuery,
} from './contact-search';
import type { CopilotNavigationLink } from './engine';
import { getMajorAreas } from '@/lib/data/bengaluru-localities';

export const PROPERTY_INTEREST_LIMIT = 6;
export const PROPERTY_INTEREST_FULL_LIMIT = 10;
export const PROPERTY_INTEREST_AUDIENCE_LIMIT = 500;

export type InterestSignal =
  | 'any'
  | 'enquired'
  | 'viewed'
  | 'shortlisted'
  | 'visited'
  | 'liked'
  | 'interested';

export interface PropertyInterestQuery {
  direction: 'contacts' | 'properties';
  propertyIds: string[];
  ownerContactIds: string[];
  ownerName: string | null;
  propertyProbe: string | null;
  contactIds: string[];
  contactName: string | null;
  signal: InterestSignal;
  since: string | null;
  sinceLabel: string | null;
  /** No listing or contact named: every listing inside the time window. */
  across: boolean;
  /** The listing was named in plain words; no match falls through to other answers. */
  loose?: boolean;
  /** Activity on the public showcase, not one listing. */
  portal?: boolean;
  /** The member asked for everyone, so the longer list is returned. */
  full?: boolean;
  /** Only contacts with one of these classifications. */
  roles?: string[];
}

export interface InterestProperty {
  id: string;
  title: string | null;
  code: string | null;
  ownerName: string | null;
}

export interface InterestContact {
  id: string;
  label: string;
  classification: string | null;
}

export interface PropertyInterestMatch {
  propertyId: string;
  propertyTitle: string | null;
  propertyCode: string | null;
  contactId: string;
  label: string;
  classification: string | null;
  enquired: boolean;
  viewsCount: number;
  shortlisted: boolean;
  visited: boolean;
  liked: boolean;
  /** The lead's own Interested answer on listing_feedback. */
  interested: boolean;
  journeyStage: string | null;
  journeyStatus: string | null;
  /** Known only because the member shared the listing; no sign of interest. */
  sharedOnly?: boolean;
  lastAt: string | null;
  /** The contact's WhatsApp thread, when one exists. */
  conversationId: string | null;
}

export interface PropertyInterestResult {
  properties: InterestProperty[];
  contacts: InterestContact[];
  matches: PropertyInterestMatch[];
  total: number;
  /** No listing matched every word, so the closest ones were used. */
  closest?: boolean;
}

/** Everyone behind an interest answer, for a broadcast. */
export interface PropertyInterestAudience {
  properties: InterestProperty[];
  matches: PropertyInterestMatch[];
  total: number;
  closest?: boolean;
}

export type PropertyInterestExecutor = (
  query: PropertyInterestQuery
) => Promise<PropertyInterestResult>;

const PROPERTY_NOUN =
  '(?:propert(?:y|ies)|listings?|flats?|plots?|sites?|villas?|houses?|homes?|apartments?|offices?|shops?|units?|lands?|buildings?|projects?|farms?|farm\\s*houses?|pent\\s*houses?|bungalows?|showrooms?|warehouses?|godowns?)';
const ENGAGEMENT =
  /\b(?:show(?:ed|n|s|ing)?|express(?:ed|es|ing)?|ha(?:ve|s|d)|indicat(?:ed|es))\s+(?:an?\s+|any\s+|some\s+|their\s+)?interest\b|\binterested\b|\bkeen\s+on\b|\benquir(?:e|ed|ies|y|ing)\b|\binquir(?:e|ed|ies|y|ing)\b|\bview(?:ed|s|ing)?\b|\bvisit(?:ed|s|ing)?\b|\bshortlist(?:ed|s|ing)?\b|\blik(?:ed|es)\b|\bengag(?:ed|ing)\b|\bresponded\b|\basked\s+(?:about|for)\b|\bsaw\b|\bseen\b|\bchecked\s+out\b|\bopened\b|\bclicked\b|\blooked\s+at\b|\bdekha\b|\bpoocha\b|\bpuchha\b/i;
const PAST_ENGAGEMENT =
  /\b(?:show(?:ed|n)|express(?:ed)|ha(?:ve|s|d)|indicat(?:ed))\s+(?:an?\s+|any\s+|some\s+|their\s+)?interest\b|\benquir(?:ed|ies|y)\b|\binquir(?:ed|ies|y)\b|\bviewed\b|\bvisited\b|\bshortlisted\b|\bliked\b|\bengaged\b|\bresponded\b|\basked\s+about\b|\bsaw\b|\bseen\b|\bchecked\s+out\b|\bopened\b|\bclicked\b|\blooked\s+at\b|\bdekha\b|\bpoocha\b|\bpuchha\b/i;
const NOT_A_NAME =
  /^(?:owner|owners|seller|sellers|landlord|client|clients|buyer|buyers|customer|customers|user|users|agent|agents|today|yesterday|tomorrow|week|month|year|this|that|these|those|my|our|your|their|his|her|its|someone|anyone|everyone|team|company|firm|builder|builders|tenant|tenants|lead|leads|contact|contacts|the|a|an|all|any|each|every|which|what|who|whose|it|list|one|in|on|at|about|for|of|to|with|from|by|and|or|interest|interested|enquired|enquire|enquiry|enquiries|inquired|inquire|inquiry|inquiries|viewed|view|views|visited|visit|shortlisted|liked|showed|shown|show|expressed|seen|saw|is|are|was|were|has|have|had|did|does|do|also|regarding|towards|been|being|already|just|ever|never|still|yet|recently|lately|all|kaun|kon|koi|ne|ki|ka|ke|jo|jisne|kisne|mein|me|hai|hain|ko|se|ya|aur)$/i;
const NAME_WORD = String.raw`[\p{L}][\p{L}\p{N}.'’-]*`;
const NAME = String.raw`(${NAME_WORD}(?:\s+${NAME_WORD}){0,2})`;
const OWNER_POSSESSIVE = new RegExp(
  String.raw`\b${NAME}(?:['’]s|\s+k[aei])\s+(?:(?:new|old|latest|recent|listed|commercial|residential|rental|rented|\d+\s*bhk)\s+)*${PROPERTY_NOUN}\b`,
  'iu'
);
const OWNER_CLAUSES: RegExp[] = [
  new RegExp(
    String.raw`\b${PROPERTY_NOUN}\s+(?:where|whose|for\s+which|of\s+which|in\s+which)\s+${NAME}\s+is\s+the\s+(?:owner|seller|landlord)\b`,
    'iu'
  ),
  new RegExp(
    String.raw`\b${PROPERTY_NOUN}\s+(?:owned|listed|posted|uploaded|put\s+up|sold|added)\s+by\s+${NAME}\b`,
    'iu'
  ),
  new RegExp(
    String.raw`\b${PROPERTY_NOUN}\s+(?:belonging\s+to|of\s+(?:the\s+)?owner|from\s+(?:the\s+)?owner)\s+${NAME}\b`,
    'iu'
  ),
  new RegExp(
    String.raw`\b(?:owner|seller|landlord)\s+(?:is\s+|named\s+|called\s+)?${NAME}(?=\s*$|[\s,.?!;])`,
    'iu'
  ),
  new RegExp(
    String.raw`\b${NAME}\s+is\s+the\s+(?:owner|seller|landlord)\b`,
    'iu'
  ),
];
const NAMED_TITLE = new RegExp(
  String.raw`\b${PROPERTY_NOUN}\s+(?:called|named|titled)\s+["“']?([^"”'?!.]+?)["”']?\s*(?:$|[?!.]|\s+(?:this|last|past|today|yesterday|in|since|during)\b)`,
  'iu'
);
const QUOTED_TITLE = /["“]([^"”]{3,80})["”]/u;
const DESCRIBED_PROPERTY = new RegExp(
  String.raw`\b(?:about|on|for|in|at|to|towards)\s+(?:the|this|that|our|my)\s+((?:(?!\b(?:${PROPERTY_NOUN.slice(3, -1)})\b)[^,.?!;'’]){2,60}?)\s+(${PROPERTY_NOUN})(?=\s*$|[\s,.?!;])`,
  'iu'
);
const GENERIC_NOUN = /^(?:propert(?:y|ies)|listings?|units?)$/i;
const UNNAMED_PROPERTY = new RegExp(
  String.raw`\b(?:my|our|this|that|his|her|their|the\s+(?:owner|seller|client|landlord)['’]s)\s+(?:own\s+)?${PROPERTY_NOUN}\b`,
  'iu'
);
const OWNER_QUESTION =
  /\b(?:who(?:['’]s|\s+is|\s+are)\s+the\s+(?:owner|seller|landlord)s?|owner\s+(?:details|contact|phone|number|name)|owner\s+of\s+(?:this|that|the|prop))\b/i;
const SUBJECT_WORDS =
  /\b(?:who|whom|which|what|list|find|any|how\s+many|contacts?|buyers?|leads?|clients?|customers?|people|tenants?|investors?|enquir(?:y|ies)|inquir(?:y|ies)|interests?|audience|shortlist|propert(?:y|ies)|listings?|kaun|kon|koi|kisne|jisne)\b/i;
const NAVIGATION_COMMAND =
  /^\s*(?:please\s+)?(?:open|show|view|take\s+me\s+to|go\s+to)\s+(?:me\s+)?(?:the\s+)?[#@&]/i;
const HASH_TOKEN = /(?:^|\s)#([^#@&\n?!;,]{2,100})/u;
const PROBE_TAIL = new RegExp(
  String.raw`^(?:${PROPERTY_NOUN.slice(3, -1)}|the|a|an|this|that|these|those|my|our|your|today|yesterday|week|month|days?|hours?|last|past|previous|recently|lately|please|now|again|all|in|for|about|on|of|to|and|or|from|at|with|since|during|aaj|kal)$`,
  'iu'
);
const MENTION_SYMBOL = /(^|[\s(])[@&](?=\S)/gu;
const CONTACT_SUBJECT_FORMS: RegExp[] = [
  new RegExp(
    String.raw`\b(?:what|which)\s+(?:all\s+)?(?:has|have|had|did|does|do|is|was|are|were)\s+${NAME}\s+(?:been\s+)?(?:enquired|enquiring|enquire|inquired|inquiring|inquire|viewed|viewing|view|visited|visiting|visit|shortlisted|shortlisting|shortlist|liked|likes|seen|see|saw|asked|asking|ask|responded|engaged|showed|shown|show|expressed|looked|looking|opened|open|checked|check|interested)\b`,
    'iu'
  ),
  new RegExp(
    String.raw`\b(?:what|which)\s+(?:all\s+)?(?:${PROPERTY_NOUN.slice(3, -1)})\s+(?:did|has|have|was|were|is|does|do)\s+${NAME}\s+(?:enquire|inquire|view|visit|shortlist|like|see|ask|respond|engage|show|express|look|open|check|interested)`,
    'iu'
  ),
  new RegExp(
    String.raw`\b(?:${PROPERTY_NOUN.slice(3, -1)})\s+(?:that|which)\s+${NAME}\s+(?:has\s+|have\s+|had\s+|is\s+|was\s+)?(?:enquired|inquired|viewed|visited|shortlisted|liked|saw|seen|asked|responded|engaged|showed|shown|expressed|looked|opened|checked|interested)`,
    'iu'
  ),
  new RegExp(
    String.raw`\b${NAME}['’]s\s+(?:enquiries|inquiries|interests?|shortlist|views|viewed\s+(?:${PROPERTY_NOUN.slice(3, -1)}))\b`,
    'iu'
  ),
];
const SINCE_FORMS: Array<{
  pattern: RegExp;
  days?: number | ((match: RegExpExecArray) => number);
  hours?: (match: RegExpExecArray) => number;
  label: string | ((match: RegExpExecArray) => string);
}> = [
  { pattern: /\btoday\b|\baaj\b/i, days: 0, label: 'today' },
  { pattern: /\byesterday\b|\bkal\b/i, days: 1, label: 'since yesterday' },
  {
    pattern: /\b(?:this|the\s+past|past|last|previous)\s+week\b/i,
    days: 7,
    label: 'this week',
  },
  {
    pattern: /\b(?:this|the\s+past|past|last|previous)\s+month\b/i,
    days: 30,
    label: 'this month',
  },
  {
    pattern: /\b(?:last|past|previous)\s+(\d{1,3})\s+days?\b/i,
    days: (match) => Number(match[1]),
    label: (match) => `in the last ${match[1]} days`,
  },
  {
    pattern: /\b(?:last|past)\s+(\d{1,3})\s+(?:hours?|hrs?)\b/i,
    hours: (match) => Number(match[1]),
    label: (match) =>
      Number(match[1]) === 1
        ? 'in the last hour'
        : `in the last ${match[1]} hours`,
  },
  { pattern: /\brecently\b|\blately\b/i, days: 14, label: 'recently' },
];

const PORTAL_ACTIVITY =
  /\b(?:active|actively|activity|activities|brows(?:e|ed|ing)|looking|visit(?:ed|ing|s)?|came|engag(?:ed|ing)|online)\b[\s\S]{0,80}?\b(?:portal|showcase|website|web\s*site|catalog(?:ue)?|[a-z0-9-]+\.(?:com|in|co|net|org|realty))\b/i;
const PORTAL_DEFAULT_HOURS = 24;
const PORTAL_WORD =
  /^(?:portal|showcase|website|web|site|catalog(?:ue)?|[a-z0-9-]+\.(?:com|in|co|net|org|realty))$/i;
const PORTAL_TARGET =
  /\b(?:visit(?:ed|ing|s)?|view(?:ed|ing|s)?|brows(?:e|ed|ing)|checked(?:\s+out)?|opened|saw|seen)\s+(.{2,80}?)\s+(?:on|at|in|via|through|from)\s+(?:the\s+|our\s+|my\s+)?(?:portal|showcase|website|web\s*site|catalog(?:ue)?|[a-z0-9-]+\.(?:com|in|co|net|org|realty))\b/i;

const AUDIENCE_ASK =
  /\baudience\b|\b(?:buyers?|leads?|contacts?|clients?|customers?|people|enquir(?:y|ies)|inquir(?:y|ies))\s+(?:for|of|on)\b/i;
const BARE_TARGET =
  /\b(?:interest(?:ed)?|keen|enquir(?:e|ed|ies|y|ing)|inquir(?:e|ed|ies|y|ing)|asked|audience|buyers?|leads?|contacts?|clients?|customers?|people|viewed|visited|shortlisted|liked)\s+(?:in|about|for|of|on|at)\s+([^,?!;]{2,80})/iu;
const RETRY_NAME =
  /^(?:(?:no|nope|wrong)[,.!]?\s+)?(?:(?:it(?:['’]s|\s+is)\s+)?not\s+[^,.!?]{1,60}?[,.!]?\s+)?(?:i\s+(?:asked|meant|said|wanted)(?:\s+(?:for|about))?|i\s+mean|(?:(?:can|could)\s+you\s+)?(?:please\s+)?(?:try|search|check|look)\s+(?:again|once\s+more)(?:\s+(?:for|with|on))?|(?:what|how)\s+about|same\s+for|now\s+for|and\s+for)\s+(.{2,80}?)\s*[?.!]*$/iu;
const LEADING_DETERMINER =
  /^(?:the|this|that|these|those|our|my|a|an|all|any)$/i;
const LEADING_GENERIC_NOUN = /^(?:projects?|propert(?:y|ies)|listings?)$/i;
const COURTESY_TAIL =
  /[\s.,!]*\b(?:thank\s*(?:you|u)|thanks|thx|please|pls|plz|kindly)\b(?:\s+(?:so|very)\s+much|\s+a\s+lot)?[\s.!]*$/iu;
const FULL_LIST =
  /\b(?:all|every|everyone|everybody|(?:full|complete|entire|whole)\s+list)\b/i;

function withoutCourtesy(text: string): string {
  let rest = text;
  while (COURTESY_TAIL.test(rest)) rest = rest.replace(COURTESY_TAIL, '');
  return rest;
}

function readFull(text: string): { full?: boolean } {
  return FULL_LIST.test(text) ? { full: true } : {};
}

function joinSpelledLetters(text: string): string {
  return text.replace(/\b(?:\p{L}\s+){1,}\p{L}\b/gu, (run) =>
    run.replace(/\s+/g, '')
  );
}

function withoutWindow(text: string): string {
  return SINCE_FORMS.reduce(
    (rest, form) => rest.replace(form.pattern, ' '),
    text
  ).replace(/\b(?:in|for|during|over|within)\s+(?:the\s+)?(?=\s|$)/gi, ' ');
}

function cleanProbe(raw: string): string | null {
  const unwindowed = withoutWindow(withoutCourtesy(raw));
  const words = joinSpelledLetters(unwindowed)
    .replace(/[.\s]+$/u, '')
    .split(/\s+/)
    .filter(Boolean);
  while (words.length && LEADING_DETERMINER.test(words[0])) words.shift();
  while (words.length > 1 && LEADING_GENERIC_NOUN.test(words[0])) words.shift();
  while (words.length && PROBE_TAIL.test(words[words.length - 1])) {
    words.pop();
  }
  if (
    !words.length ||
    words.every((word) => NOT_A_NAME.test(word)) ||
    (words.some((word) => PORTAL_WORD.test(word)) &&
      words.every(
        (word) =>
          PORTAL_WORD.test(word) ||
          NOT_A_NAME.test(word) ||
          LEADING_DETERMINER.test(word) ||
          /^(?:or|and|&|\/|real\s*estate|property|properties)$/i.test(word)
      ))
  ) {
    return null;
  }
  const probe = words.join(' ').slice(0, 80);
  if (!/[\p{L}]/u.test(probe)) return null;
  return hasSearchCriteria(parseContactSearchQuery(probe)) ? null : probe;
}

function readBareProbe(text: string): string | null {
  const match = BARE_TARGET.exec(text);
  return match ? cleanProbe(match[1]) : null;
}

function cleanName(raw: string): string | null {
  const words = raw.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  while (words.length && NOT_A_NAME.test(words[0])) words.shift();
  while (words.length && NOT_A_NAME.test(words[words.length - 1])) words.pop();
  if (
    !words.length ||
    words.some((w) => !/[\p{L}]/u.test(w) || /[\p{N}]/u.test(w))
  ) {
    return null;
  }
  return words.join(' ').slice(0, 60);
}

function readSignal(text: string): InterestSignal {
  if (/\b(?:tapped|clicked|pressed|marked)\s+interested\b/i.test(text))
    return 'interested';
  if (/\bshortlist(?:ed|s|ing)?\b/i.test(text)) return 'shortlisted';
  if (/\b(?:site\s+)?visit(?:ed|s|ing)?\b/i.test(text)) return 'visited';
  if (/\bliked?\b|\bthumbs\s+up\b/i.test(text)) return 'liked';
  if (
    /\bview(?:ed|s|ing)?\b|\bsaw\b|\bseen\b|\bopened\b|\bclicked\b|\blooked\s+at\b|\bdekha\b/i.test(
      text
    )
  )
    return 'viewed';
  if (/\benquir|\binquir|\basked\s+about\b|\bpoocha\b|\bpuchha\b/i.test(text))
    return 'enquired';
  return 'any';
}

function istStartOfDay(now: Date, daysBack: number): Date {
  const offsetMs = 330 * 60 * 1000;
  const shifted = new Date(now.getTime() + offsetMs);
  shifted.setUTCHours(0, 0, 0, 0);
  shifted.setUTCDate(shifted.getUTCDate() - daysBack);
  return new Date(shifted.getTime() - offsetMs);
}

export function readInterestWindow(
  text: string,
  now: Date = new Date()
): { since: string | null; sinceLabel: string | null } {
  for (const form of SINCE_FORMS) {
    const match = form.pattern.exec(text);
    if (!match) continue;
    const label =
      typeof form.label === 'function' ? form.label(match) : form.label;
    if (form.hours) {
      const hours = form.hours(match);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) continue;
      return {
        since: new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString(),
        sinceLabel: label,
      };
    }
    const days =
      typeof form.days === 'function' ? form.days(match) : (form.days ?? 0);
    if (!Number.isFinite(days) || days < 0 || days > 365) continue;
    return { since: istStartOfDay(now, days).toISOString(), sinceLabel: label };
  }
  return { since: null, sinceLabel: null };
}

function readOwnerName(text: string): string | null {
  const possessive = OWNER_POSSESSIVE.exec(text);
  if (possessive) {
    const name = cleanName(possessive[1]);
    if (name) return name;
  }
  for (const clause of OWNER_CLAUSES) {
    const match = clause.exec(text);
    if (!match) continue;
    const name = cleanName(match[1]);
    if (name) return name;
  }
  return null;
}

function readPropertyProbe(
  text: string,
  allowDescribed: boolean
): string | null {
  const named = NAMED_TITLE.exec(text);
  if (named) return named[1].trim().slice(0, 80) || null;
  const quoted = QUOTED_TITLE.exec(text);
  if (quoted) return quoted[1].trim().slice(0, 80) || null;
  if (!allowDescribed) return null;
  const described = DESCRIBED_PROPERTY.exec(text);
  if (!described) return null;
  const noun = described[2].trim();
  const probe = [described[1], GENERIC_NOUN.test(noun) ? '' : noun]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(probe) ? probe.slice(0, 80) : null;
}

function readHashProbe(text: string): string | null {
  const match = HASH_TOKEN.exec(text);
  if (!match) return null;
  const words = SINCE_FORMS.reduce(
    (token, form) => token.replace(form.pattern, ' '),
    match[1]
  )
    .replace(/[.\s]+$/u, '')
    .split(/\s+/)
    .filter(Boolean);
  while (words.length && PROBE_TAIL.test(words[words.length - 1])) {
    words.pop();
  }
  const probe = words.join(' ').slice(0, 80);
  return /[\p{L}\p{N}]/u.test(probe) ? probe : null;
}

function readContactSubject(text: string): string | null {
  for (const form of CONTACT_SUBJECT_FORMS) {
    const match = form.exec(text);
    if (!match) continue;
    const name = cleanName(match[1]);
    if (name) return name;
  }
  return null;
}

export function parsePropertyInterestQuestion(
  message: string,
  entities: EntityReference[] = [],
  now: Date = new Date()
): PropertyInterestQuery | null {
  const text = message.trim();
  if (!text || text.length > 500) return null;
  if (looksLikeNonSearchRequest(text)) return null;
  if (!SUBJECT_WORDS.test(text) || NAVIGATION_COMMAND.test(text)) return null;
  const plain = text.replace(MENTION_SYMBOL, '$1');
  if (
    PORTAL_ACTIVITY.test(text) &&
    !entities.length &&
    !propertyCodeFromMessage(text) &&
    !HASH_TOKEN.test(text) &&
    !readOwnerName(plain) &&
    !namesBuyerNeed(plain) &&
    !QUOTED_TITLE.test(text) &&
    !NAMED_TITLE.test(text) &&
    !DESCRIBED_PROPERTY.test(text.replace(/\bweb\s+site\b/gi, 'website')) &&
    !readBareProbe(plain)
  ) {
    return portalListingQuery(plain, now) ?? portalQuery(text, now);
  }
  const engaged = ENGAGEMENT.test(text);
  if (OWNER_QUESTION.test(text)) return null;
  if (!engaged && !(SUBJECT_WORDS.test(text) && readOwnerName(plain))) {
    return AUDIENCE_ASK.test(text) ? looseQuery(plain, now) : null;
  }

  const propertyEntities = entities.filter((e) => e.kind === 'property');
  const contactEntities = entities.filter((e) => e.kind === 'contact');
  const hasPropertyNoun = new RegExp(
    String.raw`\b${PROPERTY_NOUN}\b`,
    'i'
  ).test(text);
  const base = {
    signal: readSignal(text),
    ...readInterestWindow(text, now),
    across: false,
    ...readFull(text),
  };

  const contactSubject = readContactSubject(plain);
  if (
    contactSubject ||
    (contactEntities.length === 1 &&
      propertyEntities.length === 0 &&
      hasPropertyNoun &&
      !OWNER_POSSESSIVE.test(plain))
  ) {
    return {
      direction: 'properties',
      propertyIds: [],
      ownerContactIds: [],
      ownerName: null,
      propertyProbe: null,
      contactIds: contactEntities.map((e) => e.id),
      contactName: contactEntities.length ? null : contactSubject,
      ...base,
    };
  }

  if (propertyEntities.length) {
    return {
      direction: 'contacts',
      propertyIds: propertyEntities.map((e) => e.id),
      ownerContactIds: [],
      ownerName: null,
      propertyProbe: null,
      contactIds: [],
      contactName: null,
      ...base,
    };
  }
  const propertyCode = propertyCodeFromMessage(text);
  if (propertyCode) {
    return {
      direction: 'contacts',
      propertyIds: [],
      ownerContactIds: [],
      ownerName: null,
      propertyProbe: propertyCode,
      contactIds: [],
      contactName: null,
      ...base,
    };
  }

  if (contactEntities.length === 1 && hasPropertyNoun) {
    return {
      direction: 'contacts',
      propertyIds: [],
      ownerContactIds: [contactEntities[0].id],
      ownerName: null,
      propertyProbe: null,
      contactIds: [],
      contactName: null,
      ...base,
    };
  }

  const hashProbe = readHashProbe(text);
  if (hashProbe) {
    return {
      direction: 'contacts',
      propertyIds: [],
      ownerContactIds: [],
      ownerName: null,
      propertyProbe: hashProbe,
      contactIds: [],
      contactName: null,
      ...base,
    };
  }

  const ownerName = readOwnerName(plain);
  const propertyProbe = ownerName
    ? null
    : readPropertyProbe(plain, PAST_ENGAGEMENT.test(text));
  const unresolved =
    !ownerName &&
    !propertyProbe &&
    engaged &&
    SUBJECT_WORDS.test(text) &&
    (base.since != null || UNNAMED_PROPERTY.test(plain));
  if (!ownerName && !propertyProbe && !unresolved) {
    return looseQuery(plain, now);
  }
  return {
    direction: 'contacts',
    propertyIds: [],
    ownerContactIds: [],
    ownerName,
    propertyProbe,
    contactIds: [],
    contactName: null,
    ...base,
    across: unresolved && base.since != null && !UNNAMED_PROPERTY.test(plain),
  };
}

function portalQuery(text: string, now: Date): PropertyInterestQuery {
  const window = readInterestWindow(text, now);
  return {
    direction: 'contacts',
    propertyIds: [],
    ownerContactIds: [],
    ownerName: null,
    propertyProbe: null,
    contactIds: [],
    contactName: null,
    signal: 'viewed',
    ...(window.since
      ? window
      : {
          since: new Date(
            now.getTime() - PORTAL_DEFAULT_HOURS * 60 * 60 * 1000
          ).toISOString(),
          sinceLabel: `in the last ${PORTAL_DEFAULT_HOURS} hours`,
        }),
    across: true,
    portal: true,
    ...readFull(text),
  };
}

function portalListingQuery(
  text: string,
  now: Date
): PropertyInterestQuery | null {
  const match = PORTAL_TARGET.exec(text);
  const propertyProbe = match ? cleanProbe(match[1]) : null;
  if (!propertyProbe || isKnownLocality(propertyProbe)) return null;
  return {
    direction: 'contacts',
    propertyIds: [],
    ownerContactIds: [],
    ownerName: null,
    propertyProbe,
    contactIds: [],
    contactName: null,
    signal: 'viewed',
    ...readInterestWindow(text, now),
    across: false,
    loose: true,
    ...readFull(text),
  };
}

function namesBuyerNeed(text: string): boolean {
  const need = parseContactSearchQuery(withoutWindow(text));
  return (
    need.areaProbes.length > 0 ||
    need.bhkMin != null ||
    need.bhkMax != null ||
    need.budgetMin != null ||
    need.budgetMax != null
  );
}

function localityKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:layout|nagar|road|block|sector|phase|stage)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

let localityKeys: Set<string> | null = null;

function isKnownLocality(probe: string): boolean {
  localityKeys ??= new Set(getMajorAreas().map(localityKey));
  const key = localityKey(probe);
  return key.length > 0 && localityKeys.has(key);
}

function looseQuery(text: string, now: Date): PropertyInterestQuery | null {
  if (namesBuyerNeed(text)) return null;
  const propertyProbe = readBareProbe(text);
  if (!propertyProbe || isKnownLocality(propertyProbe)) return null;
  return {
    direction: 'contacts',
    propertyIds: [],
    ownerContactIds: [],
    ownerName: null,
    propertyProbe,
    contactIds: [],
    contactName: null,
    signal: readSignal(text),
    ...readInterestWindow(text, now),
    across: false,
    loose: true,
    ...readFull(text),
  };
}

export function parsePropertyInterestRetry(
  message: string,
  earlierQuestions: string[],
  now: Date = new Date()
): PropertyInterestQuery | null {
  const match = RETRY_NAME.exec(message.trim().replace(MENTION_SYMBOL, '$1'));
  if (!match) return null;
  const propertyProbe = cleanProbe(match[1]);
  if (!propertyProbe) return null;
  for (const question of earlierQuestions.slice(-3).reverse()) {
    const earlier = parsePropertyInterestQuestion(question, [], now);
    if (!earlier || earlier.direction !== 'contacts') continue;
    return {
      ...earlier,
      propertyIds: [],
      ownerContactIds: [],
      ownerName: null,
      propertyProbe,
      across: false,
      loose: true,
    };
  }
  return null;
}

export function isPropertyInterestQuestion(
  message: string,
  entities: EntityReference[] = []
): boolean {
  return parsePropertyInterestQuestion(message, entities) !== null;
}

function formatDay(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

export function interestReasonLabel(match: PropertyInterestMatch): string {
  if (match.sharedOnly) return 'You shared it, no reply yet';
  const parts: string[] = [];
  if (match.enquired) parts.push('Enquired');
  if (match.viewsCount > 0) {
    parts.push(match.viewsCount > 1 ? `${match.viewsCount} views` : 'Viewed');
  }
  if (match.shortlisted) parts.push('Shortlisted');
  if (match.visited) parts.push('Site visit');
  if (match.liked) parts.push('Liked');
  if (match.interested) parts.push('Said interested');
  if (match.journeyStage) {
    parts.push(
      match.journeyStatus === 'dropped'
        ? `Dropped after ${match.journeyStage}`
        : `At ${match.journeyStage}`
    );
  }
  return parts.join(' · ');
}

export function propertyLabel(property: {
  title: string | null;
  code: string | null;
}): string {
  return property.title?.trim() || property.code || 'Untitled listing';
}

function propertyShortLabel(match: PropertyInterestMatch): string {
  return match.propertyCode || match.propertyTitle?.trim() || 'listing';
}

function signalVerb(signal: InterestSignal): string {
  switch (signal) {
    case 'enquired':
      return 'enquired about';
    case 'viewed':
      return 'viewed';
    case 'shortlisted':
      return 'were shortlisted for';
    case 'visited':
      return 'had a site visit for';
    case 'liked':
      return 'liked';
    case 'interested':
      return 'said they were interested in';
    default:
      return 'showed interest in';
  }
}

function perfectSignalVerb(signal: InterestSignal): string {
  switch (signal) {
    case 'any':
      return 'enquired about, viewed, shortlisted or visited';
    case 'shortlisted':
      return 'been shortlisted for';
    default:
      return signalVerb(signal);
  }
}

function singularSignalVerb(signal: InterestSignal): string {
  switch (signal) {
    case 'shortlisted':
      return 'was shortlisted for';
    case 'visited':
      return 'had a site visit for';
    default:
      return signalVerb(signal);
  }
}

function describeTarget(
  query: PropertyInterestQuery,
  properties: InterestProperty[]
): string {
  if (properties.length === 1) {
    const owner = properties[0].ownerName?.trim();
    return `${propertyLabel(properties[0])}${owner ? ` (${owner}'s listing)` : ''}`;
  }
  if (query.propertyProbe) {
    return `the ${properties.length} listings matching "${query.propertyProbe}"`;
  }
  const owner = query.ownerName ?? properties[0]?.ownerName?.trim();
  return owner
    ? `${owner}'s ${properties.length} listings`
    : `these ${properties.length} listings`;
}

function describeSubject(query: PropertyInterestQuery): string {
  if (query.ownerName) return `a listing owned by ${query.ownerName}`;
  if (query.ownerContactIds.length) return 'a listing owned by that contact';
  if (query.propertyProbe) return `a listing matching "${query.propertyProbe}"`;
  return 'that listing';
}

function messageLink(
  label: string,
  conversationId: string | null
): CopilotNavigationLink | null {
  if (!conversationId) return null;
  return {
    label: `Message ${label}`,
    subtitle: 'Open the WhatsApp thread',
    navigateTo: `/inbox?c=${encodeURIComponent(conversationId)}`,
  };
}

function footer(noun: 'name' | 'listing', canMessage: boolean): string {
  if (noun === 'listing') {
    return canMessage
      ? 'Tap a listing to open it, or Message to open the WhatsApp thread.'
      : 'Tap a listing to open it.';
  }
  return canMessage
    ? 'Tap a name to open the contact, or Message to open their WhatsApp thread.'
    : 'Tap a name to open the contact.';
}

function audienceLink(propertyId: string): CopilotNavigationLink {
  return {
    label: 'Listing audience',
    subtitle: 'Everyone who enquired or viewed',
    navigateTo: `/inventory?sharePropertyId=${encodeURIComponent(propertyId)}&shareAudience=1`,
  };
}

const PULSE_LINK: CopilotNavigationLink = {
  label: 'Open Pulse',
  subtitle: 'Every showcase visit, including unnamed visitors',
  navigateTo: '/pulse',
};

function contactsAnswer(
  query: PropertyInterestQuery,
  result: PropertyInterestResult
): { reply: string; links: CopilotNavigationLink[] } {
  const when = query.sinceLabel ? ` ${query.sinceLabel}` : '';
  const unnamed =
    !query.propertyIds.length &&
    !query.ownerContactIds.length &&
    !query.ownerName &&
    !query.propertyProbe;
  if (unnamed && !query.across) {
    return {
      reply:
        'Tell me which listing — pick it with # or give me its PROP code, or name its owner ("Adithi\'s property") — and I\'ll list who showed interest in it.',
      links: [{ label: 'Open Inventory', navigateTo: '/inventory' }],
    };
  }
  if (!result.properties.length && !query.across) {
    return {
      reply: `I couldn't find ${describeSubject(query)}. Pick the property with # or give me its PROP code and I'll list who showed interest.`,
      links: [{ label: 'Open Inventory', navigateTo: '/inventory' }],
    };
  }
  const closest =
    result.closest && query.propertyProbe
      ? `Nothing is named exactly "${query.propertyProbe}", so here is the closest match.\n`
      : '';
  const many = query.across || result.properties.length > 1;
  const target = query.across
    ? query.portal
      ? 'listings on your showcase'
      : 'your listings'
    : describeTarget(query, result.properties);
  const seenProperties = new Set<string>();
  const propertyLinks: CopilotNavigationLink[] = (
    query.across
      ? result.matches
          .filter((match) => {
            if (seenProperties.has(match.propertyId)) return false;
            seenProperties.add(match.propertyId);
            return true;
          })
          .map((match) => ({
            id: match.propertyId,
            title: match.propertyTitle,
            code: match.propertyCode,
          }))
      : result.properties
  )
    .slice(0, 3)
    .map((property) => ({
      label: `Open ${propertyLabel(property)}`,
      subtitle: property.code ?? undefined,
      navigateTo: entityHref('property', property.id),
    }));
  if (query.portal) propertyLinks.unshift(PULSE_LINK);
  if (result.total === 0 || !result.matches.length) {
    return {
      reply: `${closest}No contact has ${perfectSignalVerb(query.signal)} ${target}${when} yet.${query.signal === 'any' || query.portal ? '' : ' Ask without the filter to see every kind of interest.'}`,
      links: propertyLinks,
    };
  }
  const shown = result.matches.length;
  const headline =
    result.total === 1
      ? `1 contact ${singularSignalVerb(query.signal)} ${target}${when}:`
      : result.total > shown
        ? `${result.total} contacts ${signalVerb(query.signal)} ${target}${when}. Latest ${shown}:`
        : `${result.total} contacts ${signalVerb(query.signal)} ${target}${when}:`;
  const lines = result.matches.map((match) => {
    const bits = [
      match.classification,
      interestReasonLabel(match) || null,
      many ? propertyShortLabel(match) : null,
      formatDay(match.lastAt),
    ].filter((bit): bit is string => !!bit);
    return `• ${match.label}${bits.length ? ` — ${bits.join(' · ')}` : ''}`;
  });
  const seen = new Set<string>();
  const links: CopilotNavigationLink[] = [];
  for (const match of result.matches) {
    if (seen.has(match.contactId)) continue;
    seen.add(match.contactId);
    const subtitle = [
      match.classification,
      interestReasonLabel(match) || null,
      many ? propertyShortLabel(match) : null,
    ]
      .filter((bit): bit is string => !!bit)
      .join(' · ');
    links.push({
      label: match.label,
      ...(subtitle ? { subtitle } : {}),
      navigateTo: entityHref('contact', match.contactId),
    });
    const message = messageLink(match.label, match.conversationId);
    if (message) links.push(message);
  }
  if (result.total > shown && result.properties.length === 1) {
    links.push(audienceLink(result.properties[0].id));
  }
  links.push(...propertyLinks);
  const canMessage = result.matches.some((match) => match.conversationId);
  return {
    reply: `${closest}${headline}\n${lines.join('\n')}\n\n${footer('name', canMessage)}`,
    links,
  };
}

function propertiesAnswer(
  query: PropertyInterestQuery,
  result: PropertyInterestResult
): { reply: string; links: CopilotNavigationLink[] } {
  const when = query.sinceLabel ? ` ${query.sinceLabel}` : '';
  if (!result.contacts.length) {
    return {
      reply: `I couldn't find a contact${query.contactName ? ` named ${query.contactName}` : ''}. Pick them with @ and I'll list the listings they showed interest in.`,
      links: [{ label: 'Open Contacts', navigateTo: '/contacts' }],
    };
  }
  const who =
    result.contacts.length === 1
      ? result.contacts[0].label
      : `${result.contacts.length} contacts named ${query.contactName ?? 'that'}`;
  const threads = new Map<string, string>(
    result.matches.flatMap((match) =>
      match.conversationId ? [[match.contactId, match.conversationId]] : []
    )
  );
  const contactLinks: CopilotNavigationLink[] = result.contacts
    .slice(0, 3)
    .flatMap((contact) => {
      const open: CopilotNavigationLink = {
        label: `Open ${contact.label}`,
        subtitle: contact.classification ?? undefined,
        navigateTo: entityHref('contact', contact.id),
      };
      const message = messageLink(
        contact.label,
        threads.get(contact.id) ?? null
      );
      return message ? [open, message] : [open];
    });
  if (result.total === 0 || !result.matches.length) {
    return {
      reply: `${who} has not ${perfectSignalVerb(query.signal)} any listing${when} yet.`,
      links: contactLinks,
    };
  }
  const shown = result.matches.length;
  const verb =
    query.signal === 'any'
      ? 'showed interest in'
      : singularSignalVerb(query.signal);
  const headline =
    result.total > shown
      ? `${who} ${verb} ${result.total} listings${when}. Latest ${shown}:`
      : `${who} ${verb} ${result.total === 1 ? '1 listing' : `${result.total} listings`}${when}:`;
  const lines = result.matches.map((match) => {
    const bits = [
      match.propertyCode,
      interestReasonLabel(match) || null,
      result.contacts.length > 1 ? match.label : null,
      formatDay(match.lastAt),
    ].filter((bit): bit is string => !!bit);
    return `• ${match.propertyTitle?.trim() || match.propertyCode || 'Untitled listing'}${bits.length ? ` — ${bits.join(' · ')}` : ''}`;
  });
  const seen = new Set<string>();
  const links: CopilotNavigationLink[] = [];
  for (const match of result.matches) {
    if (seen.has(match.propertyId)) continue;
    seen.add(match.propertyId);
    const subtitle = [match.propertyCode, interestReasonLabel(match) || null]
      .filter((bit): bit is string => !!bit)
      .join(' · ');
    links.push({
      label:
        match.propertyTitle?.trim() || match.propertyCode || 'Untitled listing',
      ...(subtitle ? { subtitle } : {}),
      navigateTo: entityHref('property', match.propertyId),
    });
  }
  links.push(...contactLinks);
  return {
    reply: `${headline}\n${lines.join('\n')}\n\n${footer('listing', threads.size > 0)}`,
    links,
  };
}

export function buildPropertyInterestAnswer(
  query: PropertyInterestQuery,
  result: PropertyInterestResult
): { reply: string; links: CopilotNavigationLink[] } {
  return query.direction === 'properties'
    ? propertiesAnswer(query, result)
    : contactsAnswer(query, result);
}
