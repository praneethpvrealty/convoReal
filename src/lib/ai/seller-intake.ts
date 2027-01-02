import type { ParsedPropertyDraft } from '@/lib/ai/gemini';

export type SellerQuestion = 'name' | 'type' | 'location' | 'price' | 'size';

export type SellerIntakeState = {
  name: string | null;
  asked: SellerQuestion | null;
  name_asks: number;
  size_asked: boolean;
};

const DEFAULT_LISTING_INTAKE_PROMPT =
  '📋 *List Your Property*\n\n' +
  'Ready to get your property in front of serious buyers? Just share a few details and photos, ' +
  "and we'll put together a polished listing for you.\n\n" +
  '• 📸 *Photos* — any angle, as many as you have\n' +
  '• 📝 *Details* — location, price, type, BHK, area, amenities, anything else worth mentioning\n\n' +
  "Send it all at once or a bit at a time — we'll piece it together and show you a preview before it goes live.\n\n" +
  '_Type *cancel* anytime to stop._';

const SELLER_NAME_OPENER = '*To start, may I have your name?*';

const NAME_ASK_LIMIT = 3;
const UNKNOWN_CLASSIFICATIONS = new Set(['', 'Others']);

const PROPERTY_WORD =
  '(?:propert(?:y|ies)|lands?|plots?|sites?|flats?|apartments?|houses?|homes?|villas?|buildings?|bungalows?|shops?|showrooms?|offices?|office\\s+space|commercial\\s+space|farms?|farm\\s*lands?|farm\\s*houses?|warehouses?|godowns?|factory|sheds?|pgs?|acres?|guntas?|\\d+\\s*bhk)';
const OFFER_VERB =
  '(?:sell|list|rent\\s+out|lease\\s+out|let\\s+out|give\\s+(?:out\\s+)?(?:for|on)\\s+(?:rent|lease))';
const OFFERED_FOR =
  '(?:(?:for|on)\\s+(?:sale|rent|lease|selling)|to\\s+(?:sell|rent\\s+out|lease\\s+out|let\\s+out))';

const WORDS = (max: number) => `(?:[^\\s.!?\\n]+\\s+){0,${max}}?`;

const SELLING_PATTERNS = [
  new RegExp(
    `\\b${OFFER_VERB}\\s+${WORDS(3)}(?:my|our)\\s+${WORDS(5)}${PROPERTY_WORD}\\b`
  ),
  new RegExp(
    `\\b(?:i|we)\\s+(?:also\\s+|would\\s+|am\\s+|are\\s+|'?m\\s+|'?re\\s+)?(?:want|wanted|wish|like|plan|planning|looking|need|have|interested)\\s+(?:to|in)\\s+(?:${OFFER_VERB}|selling|listing|renting\\s+out|leasing\\s+out)\\b(?:\\s+${WORDS(6)}${PROPERTY_WORD}\\b|\\s*[.!]?\\s*$)`
  ),
  new RegExp(
    `^(?:(?:hi|hello|hey|sir|madam|dear|please|pls)[\\s,!.]+)*(?:want(?:ing)?\\s+to|looking\\s+to|need\\s+to|wish\\s+to)\\s+${OFFER_VERB}\\b(?:\\s+${WORDS(6)}${PROPERTY_WORD}\\b|\\s*[.!]?\\s*$)`
  ),
  new RegExp(
    `\\b(?:i|we)(?:'ve|\\s+have|\\s+own|\\s+got|\\s+have\\s+got)\\s+${WORDS(10)}${PROPERTY_WORD}\\s+${WORDS(8)}${OFFERED_FOR}\\b`
  ),
  new RegExp(
    `\\b(?:my|our)\\s+${WORDS(4)}${PROPERTY_WORD}\\s+${WORDS(6)}${OFFERED_FOR}\\b`
  ),
  new RegExp(
    `^(?:(?:hi|hello|hey|please|pls)[\\s,!.]+)*(?:sell|list)\\s+(?:(?:a|my|our|the)\\s+)?${PROPERTY_WORD}\\s*[.!]?$`
  ),
];

const NOT_SELLING =
  /\b(?:not|don'?t|do\s+not|no\s+longer|never)\s+(?:\S+\s+){0,3}(?:sell|selling|list|listing|rent)\b|\b(?:buy|buying|purchase|purchasing|invest|investing)\b|\b(?:requirement|budget|shortlist|shortlisted|wishlist|favou?rites?)\b|\b(?:seen|saw|found|liked)\b/;
const ASKS_FOR_LISTINGS =
  /\b(?:do|does|did)\s+(?:you|u|they|the\s+owner)\b|\b(?:is|are|any)\s+(?:this|that|these|those|the|any|there)\b/;
const ANOTHER_LISTING = /\b(?:another|one\s+more|new|second|next|other)\b/;
const LISTING_REQUEST = /\blist\s+(?:my|our|a|another|new)\b/;

const MAX_SELLING_MESSAGE = 1500;

function normalise(text: string | null | undefined): string {
  return (text || '')
    .toLocaleLowerCase('en-IN')
    .replace(/[’‘]/g, "'")
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

export function offersPropertyToSell(text: string | null | undefined): boolean {
  const value = normalise(text);
  if (!value || value.length > MAX_SELLING_MESSAGE) return false;
  if (NOT_SELLING.test(value) || ASKS_FOR_LISTINGS.test(value)) return false;
  return SELLING_PATTERNS.some((pattern) => pattern.test(value));
}

const ADVERTISED = new RegExp(
  `\\b${PROPERTY_WORD}\\b[\\s\\S]{0,120}?\\b${OFFERED_FOR}\\b|\\b(?:selling|${OFFERED_FOR})\\b[\\s\\S]{0,120}?\\b${PROPERTY_WORD}\\b`
);
const SEARCHES_FOR_ONE =
  /\?|\b(?:want|need|looking|searching|search|interested|require|required|show|send|share|any|under|below|within|upto|up\s+to|max|maximum)\b/;

export function advertisesProperty(text: string | null | undefined): boolean {
  const value = normalise(text);
  return (
    value.length <= MAX_SELLING_MESSAGE &&
    /\d/.test(value) &&
    ADVERTISED.test(value) &&
    !NOT_SELLING.test(value) &&
    !ASKS_FOR_LISTINGS.test(value) &&
    !SEARCHES_FOR_ONE.test(value)
  );
}

export function offersAnotherProperty(
  text: string | null | undefined
): boolean {
  const value = normalise(text);
  return (
    offersPropertyToSell(text) &&
    (ANOTHER_LISTING.test(value) || LISTING_REQUEST.test(value))
  );
}

const SELLING_FILLER = new Set(
  "hi hello hey sir madam dear please pls i i'm im we am are want wanted wish would like plan planning looking need have interested to in sell selling list listing rent lease let out give for on sale my our a an the one property properties with you your here thanks thank kindly can could and it is also".split(
    ' '
  )
);

export function carriesPropertyDetails(
  text: string | null | undefined
): boolean {
  return normalise(text)
    .split(/[\s,.!?;:]+/)
    .some((word) => word && !SELLING_FILLER.has(word));
}

export function newSellerDraft(
  contact: { name?: string | null; classification?: string | null },
  detailsGiven = false
): ParsedPropertyDraft {
  const name = contact.name?.trim() || null;
  const known =
    !!name && !UNKNOWN_CLASSIFICATIONS.has(contact.classification ?? '');
  const asksName = !known && !detailsGiven;
  return {
    images: [],
    seller_intake: {
      name: known ? name : null,
      asked: asksName ? 'name' : null,
      name_asks: asksName ? 1 : 0,
      size_asked: false,
    },
  } as unknown as ParsedPropertyDraft;
}

export function sellerIntakeIntro(
  introText: string | null | undefined,
  draft: ParsedPropertyDraft
): string {
  const intro = introText || DEFAULT_LISTING_INTAKE_PROMPT;
  return draft.seller_intake?.asked === 'name'
    ? `${intro}\n\n${SELLER_NAME_OPENER}`
    : intro;
}

function hasSize(draft: ParsedPropertyDraft): boolean {
  return Boolean(draft.area_sqft || draft.land_area || draft.dimensions);
}

function hasPrice(draft: ParsedPropertyDraft): boolean {
  if (draft.listing_type === 'Rent') return Number(draft.rent_per_month) > 0;
  if (draft.listing_type === 'JV/JD') {
    return Boolean(
      draft.jv_structure ||
      draft.owner_share_percent ||
      draft.builder_share_percent ||
      draft.goodwill_amount
    );
  }
  return Number(draft.price) > 0;
}

export function nextSellerQuestion(
  draft: ParsedPropertyDraft
): SellerQuestion | null {
  const intake = draft.seller_intake;
  if (!intake) return null;
  const sizeOpen = !hasSize(draft) && !intake.size_asked;
  if (!intake.name && intake.name_asks < NAME_ASK_LIMIT) return 'name';
  if (!draft.type && !draft.title?.trim()) return 'type';
  if (!draft.location?.trim()) return 'location';
  if (!hasPrice(draft)) {
    return draft.price_per_sqft && sizeOpen ? 'size' : 'price';
  }
  return sizeOpen ? 'size' : null;
}

export function askSellerQuestion(
  draft: ParsedPropertyDraft
): ParsedPropertyDraft {
  const intake = draft.seller_intake;
  if (!intake) return draft;
  const asked = nextSellerQuestion(draft);
  return {
    ...draft,
    seller_intake: {
      ...intake,
      asked,
      name_asks: intake.name_asks + (asked === 'name' ? 1 : 0),
      size_asked: intake.size_asked || asked === 'size',
    },
  };
}

export function sellerQuestionText(
  question: SellerQuestion,
  draft: ParsedPropertyDraft
): string {
  switch (question) {
    case 'name':
      return 'May I have your name?';
    case 'type':
      return 'What kind of property is it? For example: plot, flat, house, villa, farm land or commercial building.';
    case 'location':
      return 'Where is the property? Send the area and city, or a Google Maps link.';
    case 'price':
      if (draft.listing_type === 'Rent') {
        return 'What monthly rent are you expecting?';
      }
      if (draft.listing_type === 'JV/JD') {
        return 'What share are you looking for in the joint development? For example: 60:40.';
      }
      return 'What price are you expecting? An approximate figure is fine.';
    case 'size':
      return 'What is the size? For example: 30x40, 1200 sq ft or 2 acres. Type *skip* if you are not sure.';
  }
}

const NAME_LEAD_IN =
  /^(?:(?:hi|hello|hey|yes|sure|ok|okay)[\s,.!]+)*(?:my\s+name\s+is|name\s*(?:is|:|-)|i\s+am|i'?m|this\s+is|it'?s|myself)\s+/i;
const NAME_SHAPE = /^[\p{L}\p{M}][\p{L}\p{M}.'\s]*$/u;
const NOT_A_NAME =
  /\b(?:hi|hello|hey|yes|no|ok|okay|sure|skip|thanks|thank|why|what|who|when|where|how|please|call|owner|agent|broker|seller|interested|later|for|in|at|near|from|price|details?|photos?|sale|sell|rent|lease|cancel|confirm|negotiable)\b/i;
const PROPERTY_MENTION = new RegExp(`\\b${PROPERTY_WORD}\\b`, 'i');
const MAX_NAME_WORDS = 5;

export function readSellerName(text: string | null | undefined): string | null {
  const name = (text || '')
    .trim()
    .replace(/’/g, "'")
    .replace(NAME_LEAD_IN, '')
    .replace(/[\s.,!]+$/, '')
    .replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) return null;
  if (!NAME_SHAPE.test(name) || name.split(' ').length > MAX_NAME_WORDS) {
    return null;
  }
  if (NOT_A_NAME.test(name) || PROPERTY_MENTION.test(name)) return null;
  return name;
}

const SKIP_ANSWER =
  /^(?:skip|not\s+sure|no\s+idea|don'?t\s+know|do\s+not\s+know|na|n\/a|later|will\s+tell\s+(?:you\s+)?later|no)[\s.!]*$/i;

const ANSWER_LABEL: Record<Exclude<SellerQuestion, 'name'>, string> = {
  type: 'type of property',
  location: 'location',
  price: 'expected price',
  size: 'size',
};

const SHORT_ANSWER_WORDS = 8;

export interface SellerAnswer {
  draft: ParsedPropertyDraft;
  request: string | null;
}

export function readSellerAnswer(
  draft: ParsedPropertyDraft,
  text: string
): SellerAnswer {
  const intake = draft.seller_intake;
  const question = intake?.asked;
  if (!intake || !question) return { draft, request: text };

  if (question === 'name') {
    const name = readSellerName(text);
    if (name) {
      return {
        draft: { ...draft, seller_intake: { ...intake, name } },
        request: null,
      };
    }
    if (!SKIP_ANSWER.test(text.trim())) return { draft, request: text };
    return {
      draft: {
        ...draft,
        seller_intake: { ...intake, name_asks: NAME_ASK_LIMIT },
      },
      request: null,
    };
  }

  if (question === 'size' && SKIP_ANSWER.test(text.trim())) {
    return { draft, request: null };
  }

  const short = text.trim().split(/\s+/).length <= SHORT_ANSWER_WORDS;
  return {
    draft,
    request: short
      ? `${question === 'price' && draft.listing_type === 'Rent' ? 'monthly rent' : ANSWER_LABEL[question]}: ${text}`
      : text,
  };
}

function sellerTitle(draft: ParsedPropertyDraft): string | null {
  const place = draft.sublocality?.trim() || draft.location?.trim();
  if (!draft.type || !place) return null;
  const kind = draft.type === 'Others' ? 'Property' : draft.type.split('/')[0];
  const rooms = draft.bedrooms ? `${draft.bedrooms} BHK ` : '';
  const offer =
    draft.listing_type === 'Rent'
      ? ' for rent'
      : draft.listing_type === 'JV/JD'
        ? ' for joint development'
        : ' for sale';
  return `${rooms}${kind.trim()}${offer} in ${place.split(',')[0].trim()}`;
}

export function completeSellerDraft(
  draft: ParsedPropertyDraft,
  intake: SellerIntakeState | null | undefined
): ParsedPropertyDraft {
  if (!intake) return draft;
  return {
    ...draft,
    title: draft.title?.trim() || sellerTitle(draft),
    seller_intake: intake,
  };
}

export interface SellerContactUpdate {
  classification?: string;
  name?: string;
}

export function sellerContactUpdate(
  contact: { name?: string | null; classification?: string | null },
  sellerName: string | null | undefined
): SellerContactUpdate | null {
  const classification = contact.classification ?? '';
  if (classification === 'Buyer') return { classification: 'Owner & Buyer' };
  if (!UNKNOWN_CLASSIFICATIONS.has(classification)) return null;
  const name = sellerName?.trim();
  return {
    classification: 'Owner',
    ...(name && name !== contact.name ? { name } : {}),
  };
}
