import { unitPreferencesFromRequirement } from '@/lib/ai/unit-preferences';

// The free test for "does this message state what someone is looking
// for?", split out of buyer-qualification so the router can ask it
// without importing the ladder that the router is consulted by.
//
// It gates a paid extraction, so it must stay deterministic and free.

export const PROPERTY_TYPE_WORDS =
  '(?:land|plot|site|acres?|guntha|cents?|flat|apartment|villa|house|duplex|penthouse|studio|bhk|commercial|office|shop|retail|showroom|warehouse|godown|farm ?land|farmhouse|agricultur\\w*|residential|independent|builder floor)';

const PROPERTY_TYPE_SIGNAL = new RegExp(`\\b${PROPERTY_TYPE_WORDS}\\b`, 'i');

const BUDGET_SIGNAL =
  /(\d+\s*(?:\.\d+)?\s*(?:cr|crore|crores|lakh|lakhs|lac|lacs|l|k)\b)|\b\d{6,}\b/i;

const SIZE_SIGNAL =
  /\b\d[\d,.]*\s*(?:sq\.?\s*(?:ft|feet|yds?|yards?|mtrs?|m)|sqft|sft|square\s*(?:feet|foot|yards?|met(?:er|re)s?)|guntas?|grounds?)\b|\b\d{2,3}\s*(?:x|×|\*|by)\s*\d{2,3}\b/i;

const RUPEE_FIGURE = /(?:₹|\brs\.?|\binr)\s*\d/i;
const NOT_A_MEASURE =
  '(?![\\d,.]|\\s*(?:bhk|bed|bedrooms?|br\\b|rk\\b|sq\\w*|sft|ft|feet|acres?|cents?|guntas?|grounds?|floors?|stor(?:e)?y|years?|yrs?|months?|km|kms|mins?|minutes?)\\b)';
const GROUPED_FIGURE = new RegExp(
  `\\b\\d{1,3}(?:,\\d{2,3})+${NOT_A_MEASURE}`,
  'i'
);
const BUDGET_WITH_FIGURE = new RegExp(
  `\\bbudget\\b[^\\d]{0,20}\\d[\\d,.]*${NOT_A_MEASURE}`,
  'i'
);

/** True when the message states a budget figure, in any of the forms
 *  the preference extraction can read: "2 Cr", "₹2,00,00,000",
 *  "Rs 50 lakh", "budget 200". */
export function statesBudget(text?: string | null): boolean {
  const clean = (text || '').trim();
  return (
    BUDGET_SIGNAL.test(clean) ||
    RUPEE_FIGURE.test(clean) ||
    GROUPED_FIGURE.test(clean) ||
    BUDGET_WITH_FIGURE.test(clean)
  );
}

// "Location road width", "Size in sft", "rent per month": a buyer
// naming the field they want, with no verb at all. Not a question by
// shape and not a requirement, it fell to the qualification ladder,
// which answered "Location road width" with a fresh shortlist.
const LISTING_ATTRIBUTE =
  '(?:exact location|location|address|plot (?:no|number)|site (?:no|number)|survey (?:no|number)|block(?: (?:no|number))?|road width|width of (?:the )?road|approach road|rent per month|monthly rent|rental income|rent amount|asking price|price|rate|cost|size in (?:sq\\.? ?ft|sft|sqft)|size|area|built.?up(?: area)?|carpet area|measurement|dimensions?|plot size|site size|facing|direction|age(?: of (?:the )?(?:building|property|house))?|year built|khata|katha|floors?|parking|amenities|possession|maintenance|deposit|advance)';

const LISTING_ATTRIBUTE_MESSAGE = new RegExp(
  `^(?:(?:what(?:'s| is| are)?|and|also|pls|please|the|its|your|tell me|share|send)\\s+)*(?:${LISTING_ATTRIBUTE}(?:\\s*(?:,|&|and|/|\\+)?\\s*)){1,3}(?:(?:of|for|in|on)\\s+(?:this|it|that|the\\s+\\w+(?:\\s+\\w+)?))?(?:\\s+(?:pls|please|sir|madam))*\\s*[?.!]*$`,
  'i'
);

/** The listing fields a message names, in order: "Location, road
 *  width" → ["Location", "road width"]. */
export function namedListingAttributes(text?: string | null): string[] {
  return (
    (text || '').match(new RegExp(`\\b${LISTING_ATTRIBUTE}\\b`, 'gi')) ?? []
  );
}

/** True when the message is nothing but the name of a listing field
 *  the buyer wants — "Location road width", "Size in sft?". */
export function asksListingAttribute(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean || clean.split(/\s+/).length > 8) return false;
  return (
    LISTING_ATTRIBUTE_MESSAGE.test(clean) &&
    !statesBudget(clean) &&
    !SIZE_SIGNAL.test(clean)
  );
}

const QUESTION_SHAPE =
  /\?|^(is|are|was|were|does|do|did|can|could|will|would|which|what|where|who|whom|how|why|when|has|have)\b/i;

const LISTING_REFERENCE =
  /\b(this|it|that|these|those|the (one|same|listing|property|house|plot|site|flat|apartment|villa|building|unit|land|place)|(?:you|u)(?:'ve| have|'d| had)? (sent|shared|showed|shown|posted|forwarded)|the (photo|picture|pic|image|video|location|map|pin))\b/i;

// "Based on the location you've sent, it doesn't seem to be a 30-50
// plot": a buyer disputing a fact about the listing in hand. Not a
// question by shape, and "plot" made it a requirement, so the ladder
// filed it, asked buy-or-rent, and five replies later pitched a house
// in a locality the buyer never named. A dispute is settled by a
// person, never by a new shortlist.
//
// Every phrasing needs a listing fact beside it: "sorry wrong number,
// this isn't for me" and "that doesn't look good" name none.
const LISTING_DISPUTE =
  /\b(?:doesn'?t|does not|didn'?t|did not|isn'?t|is not|wasn'?t|was not|not)\s+(?:seem|look|appear|match|matching|the same)\b|\bmismatch(?:ed|es)?\b/i;
const LISTING_DISPUTE_BARE =
  /\b(?:wrong|incorrect|inaccurate|not (?:correct|right|accurate))\b|\b(?:seems?|looks?|appears?)\s+(?:different|wrong|off|incorrect|smaller|bigger|larger)\b/i;

/**
 * True when a question is about the listing already in the thread —
 * "is it this pink house or the one next to it?", "is this still for
 * sale?" — rather than a statement of what the lead wants.
 *
 * Such a message carries a property-type word by construction (the
 * listing is a house), which used to make it a requirement: the ladder
 * paid for an extraction, filed nothing, stood down, and the question
 * answerer was gated off it, so the lead heard nothing at all. A
 * question that states a budget, a size, or an intent to find
 * something ("do you have any villa under 2 Cr?") is still a
 * requirement.
 */
// Verbs and openers that state a search, not a question about the
// listing in hand. No qualifier words ("under", "within", "max"): a
// figure is what makes "under 2 Cr" a budget, and statesBudget reads
// the figure, while "is this plot under contract?" is a status question.
const REQUIREMENT_INTENT =
  /\b(looking|want|need|interested|searching|require|prefer|suggest|options?|any|have you|do you have|get me|find|show me|send me|share)\b/i;

const LISTING_FACT = new RegExp(
  `\\b(?:${LISTING_ATTRIBUTE}|${PROPERTY_TYPE_WORDS}|photos?|pictures?|pics?|images?|map|pin)\\b`,
  'i'
);

// "This doesn't match my budget", "it doesn't seem worth it", "these
// properties are not matching my requirement", "this area doesn't look
// good": the lead is turning the listing down, not disputing its record.
const REJECTION =
  /\b(?:budget|afford(?:able)?|expensive|costly|pricey|overpriced|worth|requirements?|criteria|preferences?|not what|what (?:i|we) (?:asked|need|want|said|am looking|are looking)|not for (?:me|us)|not interested|wrong (?:number|person|contact)|never (?:enquired|inquired|asked|contacted|requested)|something (?:else|different))\b|\b(?:doesn'?t|does not|don'?t|do not|not)\s+(?:look|seem|feel)\s+(?:good|great|nice|fine|ok(?:ay)?|suitable|convenient|right for)\b/i;

/**
 * True when the message disputes a fact about the listing already in
 * the thread: it refers to the listing, names a fact of it (a listing
 * field, a property-type word, the photo or the map) and says that fact
 * is off. A dispute that states a size or a budget is a correction the
 * ladder can file ("that's wrong, 30x40 corner site"), a search verb
 * makes it a requirement, and budget or requirement talk is a
 * rejection; all three stay with the ladder.
 */
export function disputesSharedListing(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  if (!LISTING_REFERENCE.test(clean) || !LISTING_FACT.test(clean)) return false;
  if (!LISTING_DISPUTE.test(clean) && !LISTING_DISPUTE_BARE.test(clean))
    return false;
  return (
    !statesBudget(clean) &&
    !SIZE_SIGNAL.test(clean) &&
    !REJECTION.test(clean) &&
    !REQUIREMENT_INTENT.test(clean)
  );
}

// "Where in Whitefield..?": a buyer who was just sent a villa in
// Whitefield asking where in Whitefield it is. It names no listing word,
// so it read as a locality answer and was filed as their brief, and the
// bot replied with a no-match card about a stale requirement instead of
// the villa's location. A short where-question, or "which part of X",
// that states no search is about the listing in hand.
const WHERE_QUESTION =
  /^(?:(?:and|so|but|ok(?:ay)?|sir|pls|please)[,\s]+)?(?:where|whr)\b|^(?:which|what)\s+(?:part|side|area|portion|end|phase|stage|block|sector)\s+(?:of|in)\s+\S/i;
const MAX_WHERE_QUESTION_WORDS = 8;
// "Where can I buy a villa?", "Where to buy plots in Whitefield": a
// where-question that searches.
const WHERE_SEARCH =
  /\b(?:buy|buying|purchase|rent|renting|lease|leasing|invest\w*|get|available|availability|sell|selling)\b/i;

/** True when the message is a short question about where the listing
 *  is — "Where in Whitefield?", "Where?", "Which part of HSR?". */
export function asksWhereListingIs(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean || clean.split(/\s+/).length > MAX_WHERE_QUESTION_WORDS)
    return false;
  return (
    WHERE_QUESTION.test(clean) &&
    !statesBudget(clean) &&
    !SIZE_SIGNAL.test(clean) &&
    !REQUIREMENT_INTENT.test(clean) &&
    !WHERE_SEARCH.test(clean) &&
    (!PROPERTY_TYPE_SIGNAL.test(clean) || LISTING_REFERENCE.test(clean))
  );
}

export function asksAboutSharedListing(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  if (asksListingAttribute(clean)) return true;
  if (asksWhereListingIs(clean)) return true;
  if (disputesSharedListing(clean)) return true;
  return (
    QUESTION_SHAPE.test(clean) &&
    LISTING_REFERENCE.test(clean) &&
    !statesBudget(clean) &&
    !SIZE_SIGNAL.test(clean) &&
    !REQUIREMENT_INTENT.test(clean)
  );
}

const DETAILS_WORD =
  '(?:full |complete |more |property |listing )?(?:details?|info|information|specs?|specifications?|brochure)';
const DETAILS_ASK = new RegExp(
  `(?:\\b${DETAILS_WORD}\\s*(?:\\?|(?:pls|please|plz|sir|madam)\\b)[\\s?.!]*$|\\b${DETAILS_WORD}[\\s.!]*$|^(?:pls |please |kindly )?(?:send |give |what are |tell me )?(?:the )?${DETAILS_WORD} (?:of|about|for|on)\\b|\\b(?:what are|tell me|send|give)(?: me)? (?:the )?${DETAILS_WORD}\\b|\\btell me (?:more )?about\\b)`,
  'i'
);
const NOT_A_DETAILS_ASK =
  /\b(?:thanks?|thank (?:you|u)|thx|tnx|ty|got (?:it|the)|received|noted|shared|sent|sending|sharing|here (?:is|are)|attached)\b|\b(?:my|our|his|her|their)\s+(?:\w+\s+)?(?:details?|info|information)\b/i;

// "Send me details" is nothing but the ask. "Send me" states a search
// only when it goes on to say what for ("send me 2 BHK options").
const BARE_DETAILS_ASK = new RegExp(
  `^(?:(?:hi|hello|ok(?:ay)?|yes|sure|sir|madam|pls|please|plz|kindly)[\\s,.!]+)*(?:i\\s+)?(?:send|share|give|need|want)(?:\\s+(?:me|us))?(?:\\s+(?:the|its|some|more))*\\s+${DETAILS_WORD}(?:[\\s,]+(?:pls|please|plz|sir|madam|ji))*[\\s?.!]*$`,
  'i'
);

export function asksDetailsOfDescribedListing(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean || clean.split(/\s+/).length > 16) return false;
  if (BARE_DETAILS_ASK.test(clean)) return true;
  return (
    DETAILS_ASK.test(clean) &&
    !NOT_A_DETAILS_ASK.test(clean) &&
    !REQUIREMENT_INTENT.test(clean)
  );
}

// "My requirement:\n====\nCOMMERCIAL:\n1. Outer ring road Tech parks…
// 4. … Not interested in Investment." A buyer wrote their whole
// brief as a list, and the pointer and rejection readers each found what
// they look for in it — "this all property purchase", "1800 sqft",
// "not interested" — so it was answered as a listing turned down, with
// a menu asking what didn't fit. A message laid out as a brief is a
// brief, whatever words its lines carry.
const BRIEF_HEADING =
  /^\s*(?:(?:my|our|client'?s?|buyer'?s?)\s+)?requirements?\s*(?:[:\-–=]|$)/im;
const BRIEF_LIST_ITEM = /^\s*(?:\d{1,2}[.)]|[a-z][.)]|[-•*])\s+\S/i;
const SECTION_HEADING =
  /^\s*(commercial|residential|rental|lease|plots?|land|agricultur\w*|farm ?land|industrial|retail|office|warehouse)\b[^:\n]{0,24}:\s*$/i;

function requirementFacets(text: string): number {
  return [
    PROPERTY_TYPE_SIGNAL.test(text),
    statesBudget(text),
    SIZE_SIGNAL.test(text),
  ].filter(Boolean).length;
}

/** True when the message is laid out as a requirement brief: under a
 *  "requirement:" heading, or as a list of two or more items that
 *  between them name at least two of type, budget and size. */
export function statesRequirementBrief(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  const facets = requirementFacets(clean);
  if (BRIEF_HEADING.test(clean)) return facets > 0;
  const items = clean
    .split('\n')
    .filter((line) => BRIEF_LIST_ITEM.test(line)).length;
  return items >= 2 && facets >= 2;
}

/**
 * The separate requirements one brief states, in order: "COMMERCIAL:"
 * and "RESIDENTIAL:" sections are two searches with their own budgets,
 * and filed as one they matched neither. A brief with fewer than two
 * sector headings, or a section that names no type, budget or size, is
 * one requirement and comes back whole. A line before the first heading
 * ("Only for rent in Whitefield") holds for every section, so each
 * carries it; a bare "My requirement:" heading does not.
 */
export function splitRequirementSections(text: string): string[] {
  const lines = text.trim().split('\n');
  const starts = lines.flatMap((line, i) =>
    SECTION_HEADING.test(line) ? [i] : []
  );
  if (starts.length < 2) return [text.trim()];
  const sections = starts.map((start, i) =>
    lines
      .slice(start, starts[i + 1] ?? lines.length)
      .join('\n')
      .trim()
  );
  const body = (section: string) => section.split('\n').slice(1).join('\n');
  if (!sections.every((section) => requirementFacets(body(section)) > 0))
    return [text.trim()];
  const preamble = lines
    .slice(0, starts[0])
    .filter((line) => !BRIEF_HEADING.test(line) && /[a-z0-9]/i.test(line))
    .join('\n')
    .trim();
  return preamble
    ? sections.map((section) => `${preamble}\n${section}`)
    : sections;
}

const INVENTORY_NOUN =
  '(?:commercials?|residentials?|plots?|sites?|lands?|flats?|apartments?|villas?|houses?|offices?|shops?|showrooms?|warehouses?|godowns?|buildings?|farm ?lands?|farm ?houses?|penthouses?|propert(?:y|ies)|listings?)';
const FOR_OFFER = '(?:(?:is |are )?available|for (?:sale|rent|lease)|on rent)';
const INVENTORY_ASK = new RegExp(
  `^(?:(?:hi|hello|hey|ok(?:ay)?|sir|madam|pls|please)[,.!\\s]+)*(?:(?:(?:do|did) (?:you|u) have|have (?:you|u) got|(?:is|are) there|got)\\s+)?any\\s+(?:[a-z0-9]+\\s+){0,3}?${INVENTORY_NOUN}(?:\\s+(?:options?|spaces?|propert(?:y|ies)|buildings?|plots?|units?))?(?:\\s+${FOR_OFFER}){1,2}(?:\\s+(?:now|with (?:you|u)|(?:in|at|around)\\s+[a-z0-9 .'-]{2,40}))?\\s*[?.!]*$`,
  'i'
);

/** "Any commercials available": asks what we hold of a kind, not
 *  whether the listing in the thread is still on the market. */
export function asksForInventory(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean || clean.split(/\s+/).length > 14) return false;
  return INVENTORY_ASK.test(clean) && !LISTING_REFERENCE.test(clean);
}

const FLOOR_PREFERENCE =
  /\bfloors?\s{0,3}(?:pref(?:erences?|erred)?|range)\b|\bprefer(?:red|ably|ring|ence)?\b[^.?!\n]{0,30}\bfloors?\b/i;

function statesFloorPreference(text: string): boolean {
  if (!FLOOR_PREFERENCE.test(text)) return false;
  const { floor_min, floor_max } = unitPreferencesFromRequirement(text);
  return floor_min != null || floor_max != null;
}

/**
 * True when an inbound message plausibly carries requirement detail —
 * a property type, a budget figure, a size, or an explicit "looking for".
 */
export function carriesRequirementSignal(text?: string | null): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  if (asksAboutSharedListing(clean)) return false;
  return (
    PROPERTY_TYPE_SIGNAL.test(clean) ||
    statesBudget(clean) ||
    SIZE_SIGNAL.test(clean) ||
    statesFloorPreference(clean) ||
    asksForInventory(clean)
  );
}
