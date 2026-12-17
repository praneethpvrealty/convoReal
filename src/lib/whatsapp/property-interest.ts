import { toSquareFeet } from '@/lib/area-units';
import { consonantSkeleton } from '@/lib/project-match';
import { localityStems } from '@/lib/locality-match';
import { listingAvailabilityNotice } from '@/lib/inventory/listing-status';
import type { Property } from '@/types';

export type PropertyInterestCandidate = Pick<
  Property,
  | 'id'
  | 'title'
  | 'property_code'
  | 'status'
  | 'is_published'
  | 'land_area'
  | 'land_area_unit'
  | 'area_sqft'
  | 'area_unit'
  | 'sublocality'
  | 'locality_canonical'
  | 'location'
  | 'project'
  | 'tags'
> &
  Partial<Pick<Property, 'listing_type'>>;

export type PropertyReferenceResolution<T extends PropertyInterestCandidate> =
  | {
      kind: 'match';
      matchedBy: 'code' | 'title' | 'natural' | 'context';
      property: T;
    }
  | { kind: 'ambiguous'; candidates: T[] }
  | { kind: 'unresolved' };

export interface WhatsAppCatalogOrder {
  text?: string | null;
  product_items?: Array<{
    product_retailer_id: string;
    quantity?: string | number;
    item_price?: string | number;
    currency?: string;
  }>;
}

const GENERIC_STEMS = new Set([
  'acre',
  'commercial',
  'details',
  'interested',
  'land',
  'listing',
  'property',
  'residential',
  'saw',
  'seen',
  'that',
  'this',
  'want',
]);

const AREA_PATTERN =
  /\b(\d+(?:\.\d+)?)\s*(sq\.?\s*(?:ft|feet|yard|yards|meter|meters|mtr|mtrs)|sqft|sqyd|sqm|acres?|guntas?|gunthas?|grounds?|cents?)\b/i;

// "the plot at Jayanagar 7th block 50x70": a site named by its sides
// is named by its area, and the area is what tells two plots in the
// same block apart.
const DIMENSION_PATTERN = /\b(\d{2,3})\s*(?:x|×|\*|by)\s*(\d{2,3})\b/i;

export function mentionedAreaSqft(text: string): number | null {
  const match = AREA_PATTERN.exec(text || '');
  if (!match) return null;
  return toSquareFeet(Number(match[1]), match[2]);
}

export function mentionedDimensionArea(text: string): number | null {
  const dims = DIMENSION_PATTERN.exec(text || '');
  return dims ? Number(dims[1]) * Number(dims[2]) : null;
}

export function isDirectPropertyInterest(text?: string | null): boolean {
  const value = (text || '').trim();
  if (!value) return false;

  const sawListing =
    /\b(?:i|we)\s+(?:saw|have seen|had seen|noticed|liked)\b/i.test(value);
  const refersBack =
    /(?<!\b(?:your|ur)\s+)\b(?:interested|interest|details?|information)\b[^.!?\n]{0,60}\b(?:that|this|the)\s+(?:one|property|listing)?\b/i.test(
      value
    );
  const asksAboutReference =
    /\b(?:that|this)\s+(?:one|property|listing)\b[^.!?\n]{0,60}\b(?:interested|details?|information)\b/i.test(
      value
    );

  return sawListing || refersBack || asksAboutReference;
}

function normalized(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function propertyAreaSqft(property: PropertyInterestCandidate): number | null {
  return (
    toSquareFeet(property.land_area, property.land_area_unit) ??
    toSquareFeet(property.area_sqft, property.area_unit)
  );
}

function comparableStems(value: string): string[] {
  return localityStems(value).filter(
    (stem) => stem.length >= 3 && !GENERIC_STEMS.has(stem)
  );
}

function stemsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  const aSkeleton = consonantSkeleton(a);
  const bSkeleton = consonantSkeleton(b);
  return aSkeleton.length >= 3 && aSkeleton === bSkeleton;
}

function locatorStems(property: PropertyInterestCandidate): string[] {
  const primary = [
    property.sublocality,
    property.locality_canonical,
    property.project,
  ].filter((value): value is string => Boolean(value?.trim()));
  const fields = primary.length ? primary : [property.location, property.title];
  return [...new Set(fields.flatMap((value) => comparableStems(value || '')))];
}

function exactTitleMatch<T extends PropertyInterestCandidate>(
  text: string,
  candidates: T[]
): T | null {
  const haystack = normalized(text);
  return (
    candidates
      .filter((property) => {
        const title = normalized(property.title);
        return title.length >= 8 && haystack.includes(title);
      })
      .sort((a, b) => b.title.length - a.title.length)[0] ?? null
  );
}

export async function isDeliberateEnquiry(
  matchedBy: Extract<
    PropertyReferenceResolution<PropertyInterestCandidate>,
    { kind: 'match' }
  >['matchedBy'],
  property: Pick<PropertyInterestCandidate, 'status'>,
  alreadyDiscussed: () => Promise<boolean>
): Promise<boolean> {
  if (matchedBy === 'code') return true;
  if (matchedBy !== 'title') return false;
  if (listingAvailabilityNotice(property.status) === null) return false;
  return !(await alreadyDiscussed());
}

export function refersToConversationSubject(text?: string | null): boolean {
  return /\b(?:the|this|that)\s+(?:property|listing|one)\b|\b(?:it|the same one)\b/i.test(
    text || ''
  );
}

export function resolvePropertyReference<T extends PropertyInterestCandidate>(
  text: string,
  candidates: T[],
  contextPropertyId?: string | null
): PropertyReferenceResolution<T> {
  const value = (text || '').trim();
  if (!value || candidates.length === 0) return { kind: 'unresolved' };

  const lower = value.toLowerCase();
  const byCode = candidates
    .flatMap((property) =>
      [property.property_code, property.id]
        .filter((identifier): identifier is string => Boolean(identifier))
        .map((identifier) => ({
          property,
          position: lower.indexOf(identifier.toLowerCase()),
        }))
    )
    .filter(({ position }) => position >= 0)
    .sort((a, b) => a.position - b.position)[0]?.property;
  if (byCode) return { kind: 'match', matchedBy: 'code', property: byCode };

  const byTitle = exactTitleMatch(value, candidates);
  if (byTitle) return { kind: 'match', matchedBy: 'title', property: byTitle };

  if (!isDirectPropertyInterest(value)) return { kind: 'unresolved' };

  const wantedArea = mentionedAreaSqft(value);
  // Sides are a tie-breaker, never a filter: a listing recorded with
  // dimensions but no area still matches on its locality.
  const wantedDimensionArea =
    wantedArea === null ? mentionedDimensionArea(value) : null;
  const messageStems = comparableStems(value);
  const ranked = candidates
    .filter(
      (property) =>
        property.is_published === true && property.status === 'Available'
    )
    .map((property) => {
      const matchedLocators = locatorStems(property).filter((candidate) =>
        messageStems.some((message) => stemsMatch(candidate, message))
      );
      if (matchedLocators.length === 0) return null;

      let sizeScore = 0;
      if (wantedArea !== null) {
        const actualArea = propertyAreaSqft(property);
        if (
          actualArea === null ||
          Math.abs(actualArea - wantedArea) / wantedArea > 0.1
        ) {
          return null;
        }
        sizeScore = 30;
      } else if (wantedDimensionArea !== null) {
        // Sides describe the land, so only a recorded land area can
        // contradict them; a house recorded by built-up area alone
        // still matches on its locality.
        const landArea = toSquareFeet(
          property.land_area,
          property.land_area_unit
        );
        if (
          landArea !== null &&
          Math.abs(landArea - wantedDimensionArea) / wantedDimensionArea <= 0.1
        ) {
          sizeScore = 30;
        }
      }

      return {
        property,
        score: 50 + sizeScore + Math.min(matchedLocators.length, 2) * 5,
      };
    })
    .filter((entry): entry is { property: T; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) {
    // Portal and campaign leads are linked to a property before the first
    // outreach is sent. Their reply is commonly just "the property" or
    // "this listing", so there is deliberately no locality/title to rank.
    // Use that persisted conversational subject only for an anaphoric reply;
    // a new, unmatched locality must still go to an agent rather than being
    // silently attached to an old listing.
    const contextualProperty = refersToConversationSubject(value)
      ? candidates.find(
          (property) =>
            property.id === contextPropertyId &&
            property.is_published === true &&
            property.status === 'Available'
        )
      : null;
    if (contextualProperty) {
      return {
        kind: 'match',
        matchedBy: 'context',
        property: contextualProperty,
      };
    }
    return { kind: 'unresolved' };
  }
  const top = ranked.filter((entry) => entry.score === ranked[0].score);
  if (top.length > 1) {
    return {
      kind: 'ambiguous',
      candidates: top.map((entry) => entry.property),
    };
  }
  return {
    kind: 'match',
    matchedBy: 'natural',
    property: ranked[0].property,
  };
}

function firstName(name?: string | null): string {
  const parts = name?.trim().split(/\s+/).filter(Boolean) || [];
  if (parts.length === 0) return 'there';
  if (/^(?:dr|mr|mrs|ms)\.?$/i.test(parts[0]) && parts.length > 1) {
    return `${parts[0]} ${parts.at(-1)}`;
  }
  return parts[0];
}

export interface PropertyInterestActions {
  ownerContactRequested?: boolean;
  visitRequested?: boolean;
}

export function buildPropertyInterestAck(
  contactName: string | null | undefined,
  propertyTitle: string,
  actions: PropertyInterestActions = {}
): string {
  if (actions.visitRequested && actions.ownerContactRequested) {
    return `Certainly ${firstName(contactName)} — I found the *${propertyTitle}* you enquired about. I'll share the property details now, and I've alerted our team to coordinate the site visit and your conversation with the owner. Please send your preferred date and time for the visit.`;
  }
  if (actions.visitRequested) {
    return `Certainly ${firstName(contactName)} — I found the *${propertyTitle}* you enquired about. I'll share the property details now, and I've alerted our team to coordinate a site visit. Please send your preferred date and time.`;
  }
  if (actions.ownerContactRequested) {
    return `Certainly ${firstName(contactName)} — I found the *${propertyTitle}* you enquired about. I'll share the property details now, and I've alerted our team to help connect you with the owner.`;
  }
  return `Thanks ${firstName(contactName)} — yes, I found the *${propertyTitle}* you mean. Sharing the property details now 👇`;
}

export function buildPropertyInterestQuestion(): string {
  return "Do you have any specific questions about this property? Reply here — I've alerted the right agent, and they'll take it from here.";
}

export function buildUnresolvedPropertyInterestAck(
  contactName: string | null | undefined
): string {
  return `Thanks ${firstName(contactName)} — I've noted the property you mentioned. I couldn't safely pin it to one listing, so I've asked our team to confirm the right property and send you the details here.`;
}

function formatCatalogAmount(
  value: string | number,
  currency?: string
): string {
  const numeric = Number(value);
  const amount = Number.isFinite(numeric)
    ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(
        numeric
      )
    : String(value);
  return currency ? `${currency} ${amount}` : amount;
}

/** Turns Meta's structured catalog selection into readable inbox text. */
export function buildCatalogOrderMessage(
  order?: WhatsAppCatalogOrder | null
): string {
  const lines = ['Property selected from the WhatsApp catalog'];

  for (const item of order?.product_items || []) {
    const quantity = Number(item.quantity || 1);
    const price =
      item.item_price === undefined
        ? ''
        : ` · ${formatCatalogAmount(item.item_price, item.currency)}`;
    lines.push(
      `• ${item.product_retailer_id}${quantity > 1 ? ` × ${quantity}` : ''}${price}`
    );
  }

  if (order?.text?.trim()) lines.push(`Note: ${order.text.trim()}`);
  return lines.join('\n');
}
