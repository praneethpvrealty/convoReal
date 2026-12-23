import {
  generateJsonFromParts,
  looksLikePropertyListing,
  normalizePropertyType,
  type GeminiPart,
  type ParsedPropertyDraft,
} from '@/lib/ai/gemini';
import {
  applyListingDerivations,
  canonicalAreaUnit,
  extractRateQuote,
  parseDimensionsToSqft,
} from '@/lib/ai/listing-derivations';
import { parseJsonResponse } from '@/lib/invoices/document-extract';

export type DraftPhotoKind =
  | 'property_photo'
  | 'listing_details'
  | 'legal_document'
  | 'identity_document'
  | 'other';

export type DraftPhotoDetails = Partial<ParsedPropertyDraft>;

export interface StoredDraftPhoto {
  image: string | null;
  document: string | null;
  details: DraftPhotoDetails | null;
  caption: string | null;
}

const DRAFT_PHOTO_KINDS: readonly DraftPhotoKind[] = [
  'property_photo',
  'listing_details',
  'legal_document',
  'identity_document',
  'other',
];

const DRAFT_PHOTO_READ_TIMEOUT_MS = 40_000;
const DRAFT_PHOTO_KIND_TIMEOUT_MS = 15_000;

export const UNRECOGNISED_PHOTO_REPLY =
  "📷 *I couldn't tell what this photo is for.* If it belongs to a listing, send the property details first and then the photos. If it's a document or an advert, send a clearer, closer picture.";

export const UNSUPPORTED_LISTING_FILE_REPLY =
  '📎 *I can only take photos here.* Please send the property details as text, and any pictures or document pages as photos.';

const KIND_INSTRUCTIONS = `
You sort pictures sent to a real-estate agent's WhatsApp number. The page
may be sideways or upside down. Return JSON {"kind": "<one value>"}:
  legal_document     a page or photograph of an official or signed property
                     record: sale deed, agreement, khata, e-Khata, tax-paid
                     receipt, encumbrance certificate, RTC / Pahani, mutation,
                     conversion order, survey sketch, or a layout plan that
                     carries signatures, stamps or a government seal
  identity_document  Aadhaar, PAN, passport, licence, cheque or bank record
  listing_details    an advert, poster, brochure page, unsigned plan or
                     screenshot of text whose words describe a property
  property_photo     a photograph or render of a building, room, plot, road
                     or view, even with a watermark, logo or name board
  other              anything else, such as a visiting card or a chat about
                     something other than a property
Return ONLY valid JSON.`;

const LEGAL_DOCUMENT_INSTRUCTIONS = `
You read one page of an Indian property record (sale deed, khata, tax
receipt, survey sketch, layout plan and similar) to describe the ONE property
it is about. The page may be sideways or upside down, and may be in an Indian
language. Return JSON with page_text first, then the other keys, in English,
only where page_text states them:
  page_text        the words on the page about the property itself, copied
                   exactly as printed: its numbers, areas, layout and place
                   names. Write [illegible] for anything you cannot read with
                   certainty; never fill in what it probably says
  site_number      the site, plot or property number, as printed
  type             one of "Flat/ Apartment", "Residential House", "Villa",
                   "Residential Land/ Plot", "Commercial Building",
                   "Commercial Plot", "Commercial Land", "Industrial Land",
                   "Agricultural Land"
  project          the named layout, project or society, as printed
  location         layout or street, village, hobli, taluk on one line
  sublocality      the village or locality
  city             the city, or the district when there is no city
  state            the state
  land_area        the site area of this property, a plain number
  land_area_unit   "Sq.Ft.", "Sq.Mtr.", "Acre", "Gunta", "Cent" or "Ground"
  dimensions       the site's sides in feet, e.g. "30x40"
  area_sqft        built-up area in square feet
  facing_direction only when the page states it

A deed often also describes the whole layout, its roads and its parks.
Those areas are NOT this property: use only the schedule for the site being
conveyed. A plan showing many plots describes no single one: give only
project and location for it. If the page is too small or blurred to read,
return only page_text. Never return a price, sale consideration, tax
amount, person's or company's name, phone number or identity number. Omit a
key rather than guessing. Return ONLY valid JSON.`;

function photoParts(
  buffer: Uint8Array,
  mimeType: string,
  prompt: string
): GeminiPart[] {
  return [
    {
      inlineData: { mimeType, data: Buffer.from(buffer).toString('base64') },
    },
    { text: prompt },
  ];
}

export function isPhotoMimeType(mimeType: string | null | undefined): boolean {
  return /^image\/(?:jpe?g|png|webp|heic|heif)\b/i.test(mimeType ?? '');
}

export function isPrivatePhotoKind(kind: DraftPhotoKind | null): boolean {
  return (
    kind === null || kind === 'legal_document' || kind === 'identity_document'
  );
}

async function askPhotoKind(
  buffer: Uint8Array,
  mimeType: string
): Promise<DraftPhotoKind | null> {
  try {
    const response = await generateJsonFromParts(
      photoParts(buffer, mimeType, 'Sort this picture.'),
      KIND_INSTRUCTIONS,
      {
        tier: 'lite',
        feature: 'draft_photo_kind',
        signal: AbortSignal.timeout(DRAFT_PHOTO_KIND_TIMEOUT_MS),
      }
    );
    const kind = (parseJsonResponse(response) as { kind?: unknown } | null)
      ?.kind;
    return DRAFT_PHOTO_KINDS.find((known) => known === kind) ?? null;
  } catch (err) {
    console.error('[draft-photo-reading] sorting a photo failed:', err);
    return null;
  }
}

export async function classifyDraftPhoto(
  buffer: Uint8Array,
  mimeType: string
): Promise<DraftPhotoKind | null> {
  return (
    (await askPhotoKind(buffer, mimeType)) ??
    (await askPhotoKind(buffer, mimeType))
  );
}

function text(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null;
  return value.replace(/\s+/g, ' ').trim().slice(0, max) || null;
}

function positive(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace(/,/g, '')) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1e9
    ? n
    : null;
}

function normalised(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9.]+/g, ' ');
}

function printedNumbers(pageText: string): Set<number> {
  return new Set(
    (pageText.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) =>
      Number(n.replace(/,/g, ''))
    )
  );
}

function recordTitle(
  type: string | null | undefined,
  siteNumber: string | null,
  place: string | null | undefined
): string | null {
  if (!place || (!siteNumber && !type)) return null;
  const kind = type?.replace('Residential Land/ Plot', 'Residential Plot');
  return `${kind ?? 'Property'}${siteNumber ? ` No. ${siteNumber}` : ''} in ${place}`;
}

export function sanitiseLegalDocument(raw: unknown): DraftPhotoDetails {
  if (!raw || typeof raw !== 'object') return {};
  const input = raw as Record<string, unknown>;
  const details: DraftPhotoDetails = {};
  const pageText = typeof input.page_text === 'string' ? input.page_text : '';
  const numbers = printedNumbers(pageText);
  const printed = (value: string) =>
    ` ${normalised(pageText)} `.includes(` ${normalised(value).trim()} `);
  for (const key of [
    'location',
    'sublocality',
    'city',
    'state',
    'facing_direction',
  ] as const) {
    const value = text(input[key]);
    if (value) details[key] = value;
  }
  const project = text(input.project);
  if (project && printed(project)) details.project = project;
  const type = text(input.type);
  if (type) {
    details.type = normalizePropertyType(type) as ParsedPropertyDraft['type'];
  }
  const landArea = positive(input.land_area);
  const unit = text(input.land_area_unit);
  if (landArea && numbers.has(landArea) && (!unit || canonicalAreaUnit(unit))) {
    details.land_area = landArea;
    details.land_area_unit = unit ?? 'Sq.Ft.';
  }
  const dimensions = text(input.dimensions, 40);
  if (
    dimensions &&
    parseDimensionsToSqft(dimensions) &&
    [...printedNumbers(dimensions)].every((side) => numbers.has(side))
  ) {
    details.dimensions = dimensions;
  }
  const builtUp = positive(input.area_sqft);
  if (builtUp && numbers.has(builtUp)) details.area_sqft = builtUp;
  const siteNumber = text(input.site_number, 40);
  const title = recordTitle(
    details.type,
    siteNumber && printed(siteNumber) ? siteNumber : null,
    details.project ?? details.sublocality
  );
  if (title) details.title = title;
  return details;
}

export async function readLegalDocumentPhoto(
  buffer: Uint8Array,
  mimeType: string
): Promise<DraftPhotoDetails> {
  const response = await generateJsonFromParts(
    photoParts(buffer, mimeType, 'Describe the property in this record.'),
    LEGAL_DOCUMENT_INSTRUCTIONS,
    {
      feature: 'listing_parse',
      thinking: 'low',
      signal: AbortSignal.timeout(DRAFT_PHOTO_READ_TIMEOUT_MS),
    }
  );
  return sanitiseLegalDocument(parseJsonResponse(response));
}

export function photoReadTarget(
  kind: DraftPhotoKind | null,
  caption: string | null
): 'legal' | 'listing' | null {
  if (kind === 'legal_document') return 'legal';
  if (kind === null || kind === 'identity_document') return null;
  if (kind === 'listing_details') return 'listing';
  return looksLikePropertyListing(caption ?? undefined) ? 'listing' : null;
}

function isEmpty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

export function hasPhotoDetails(details: DraftPhotoDetails): boolean {
  return Object.entries(details).some(
    ([key, value]) =>
      !['listing_type', 'land_area_unit', 'images'].includes(key) &&
      !isEmpty(value)
  );
}

export function fillDraftFromPhoto(
  draft: ParsedPropertyDraft,
  details: DraftPhotoDetails | null,
  caption?: string | null
): ParsedPropertyDraft {
  if (!details && !caption) return draft;
  const next = { ...draft } as Record<string, unknown>;
  const {
    land_area,
    land_area_unit,
    price,
    price_per_sqft,
    price_from_rate,
    listing_type,
    ...rest
  } = details ?? {};
  const unpriced = isEmpty(draft.price) && isEmpty(draft.price_per_sqft);
  for (const [key, value] of Object.entries(rest)) {
    if (key === 'images' || key === 'documents') continue;
    if (isEmpty(next[key]) && !isEmpty(value)) next[key] = value;
  }
  if (isEmpty(draft.land_area) && !isEmpty(land_area)) {
    next.land_area = land_area;
    next.land_area_unit = land_area_unit ?? 'Sq.Ft.';
  }
  if (listing_type && (isEmpty(draft.listing_type) || unpriced)) {
    if (isEmpty(draft.listing_type) || draft.listing_type === 'Sale') {
      next.listing_type = listing_type;
    }
  }
  if (unpriced) {
    if (!isEmpty(price)) next.price = price;
    if (!isEmpty(price_per_sqft)) next.price_per_sqft = price_per_sqft;
    if (price_from_rate !== undefined) next.price_from_rate = price_from_rate;
  }
  const filled = next as unknown as ParsedPropertyDraft;
  return applyListingDerivations(
    filled,
    unpriced && extractRateQuote(caption) ? caption : null,
    filled
  );
}

function withEntry(list: string[] | undefined, entry: string | null): string[] {
  const current = list ?? [];
  return !entry || current.includes(entry) ? current : [...current, entry];
}

export function addPhotoToDraft(
  draft: ParsedPropertyDraft,
  photo: StoredDraftPhoto
): ParsedPropertyDraft {
  return {
    ...fillDraftFromPhoto(draft, photo.details, photo.caption),
    images: withEntry(draft.images, photo.image),
    documents: withEntry(draft.documents, photo.document),
  };
}

export function photosAddedHeader(
  draft: Pick<ParsedPropertyDraft, 'images' | 'documents'>
): string {
  const photos = draft.images?.length ?? 0;
  const documents = draft.documents?.length ?? 0;
  const kept = `📄 Documents attached: *${documents}*, kept out of the listing photos. Please check any details I read from them, and if one was an ordinary property photo, send it again.`;
  if (!documents) {
    return `📸 *Photos added successfully!* Total photos attached: *${photos}*.`;
  }
  if (!photos) return kept;
  return `📸 *Photos added successfully!* Total photos attached: *${photos}*.\n${kept}`;
}
