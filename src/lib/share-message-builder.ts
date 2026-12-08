// ============================================================
// Property share-message builder — one place that composes the
// outbound "send this listing to someone" text for the share
// dialog. Pure functions so the exact message a client or
// co-broker receives is unit-testable.
//
// Detail levels:
//   quick    — title + price + link (a teaser)
//   standard — headline specs line + price + link
//   complete — every filled field, WhatsApp-formatted, so the
//              recipient needs nothing beyond this one message.
// ============================================================

import type { Property } from '@/types';
import { isLocationGuarded } from '@/lib/inventory/location-guard';
import { propertyMapPin } from '@/lib/maps/map-links';
import {
  isTeaserGated,
  priceBand,
  teaserTitle,
} from '@/lib/inventory/showcase-visibility';
import { formatCurrency } from '@/lib/format/currency';
import { floorLabel } from '@/lib/inventory/floor-label';
import { appendListingStatusNote } from '@/lib/inventory/listing-status';

export type ShareAudience = 'client' | 'agent';
export type ShareDetailLevel = 'quick' | 'standard' | 'complete';
export type ShareTone = 'professional' | 'casual' | 'friendly';

export interface ShareMessageInput {
  property: Property;
  url: string;
  audience: ShareAudience;
  detail: ShareDetailLevel;
  tone: ShareTone;
  currency?: string;
  agentName?: string;
  agentPhone?: string;
  /** How long the share grant riding this link lives ("7 days"), quoted
   *  back to a co-broker in the confidentiality note. */
  grantTtlLabel?: string;
}

const EARNED_TITLES = new Set(['dr', 'prof']);

const GREETING_HONORIFICS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'mstr',
  'master',
  'dr',
  'prof',
  'shri',
  'sri',
  'smt',
  'kum',
  'sir',
  'madam',
  'mx',
]);

/**
 * Name to greet a contact by: the full name with any leading honorific
 * dropped, so "Mr Jitender Kothari" greets as "Jitender Kothari" and
 * "KP Anand" as "KP Anand". An earned title stays: "Dr Subbaiha" greets
 * as "Dr Subbaiha". Falls back to the raw name when it is only an
 * honorific.
 */
export function greetingName(name?: string | null): string | null {
  const tokens = (name || '').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  let title = '';
  while (i < tokens.length) {
    const bare = tokens[i].replace(/\./g, '').toLowerCase();
    if (!GREETING_HONORIFICS.has(bare)) break;
    if (EARNED_TITLES.has(bare)) title = tokens[i];
    i++;
  }
  const rest = tokens.slice(i);
  if (rest.length > 0) return [title, ...rest].filter(Boolean).join(' ');
  return tokens.length > 0 ? tokens.join(' ') : null;
}

export function formatShareAmount(
  amount: number | null | undefined,
  currency: string = 'INR'
): string {
  const n = Number(amount);
  if (!n || isNaN(n) || n <= 0) return '';
  return formatCurrency(n, currency);
}

function priceLine(property: Property, currency: string): string {
  if (
    property.listing_type === 'Rent' ||
    property.listing_type === 'Built to Suit'
  ) {
    const rent = formatShareAmount(property.rent_per_month, currency);
    if (!rent) return 'Price on request';
    const maint = formatShareAmount(property.maintenance, currency);
    return maint ? `${rent}/mo + ${maint} maintenance` : `${rent}/mo`;
  }
  if (property.listing_type === 'JV/JD') {
    if (property.owner_share_percent && property.builder_share_percent) {
      return `JV — Owner ${property.owner_share_percent}% : Builder ${property.builder_share_percent}%`;
    }
    return 'JV/JD — terms on request';
  }
  return formatShareAmount(property.price, currency) || 'Price on request';
}

function locationLine(property: Property): string {
  const locality = [property.sublocality, property.city, property.state]
    .filter(Boolean)
    .join(', ');
  if (locality) return locality;
  return isLocationGuarded(property) ? '' : property.location || '';
}

function areaParts(property: Property): string[] {
  const isLand =
    (property.type || '').includes('Land') ||
    (property.type || '').includes('Plot');
  const land = property.land_area
    ? `${property.land_area} ${property.land_area_unit || 'sqft'}`
    : '';
  if (isLand) return land ? [land] : [];
  const built = property.area_sqft
    ? `${property.area_sqft} ${property.area_unit || 'sqft'}`
    : '';
  if (!land) return built ? [built] : [];
  return built ? [`${built} built-up`, `${land} land`] : [`${land} land`];
}

function specsLine(property: Property): string {
  return [
    property.bedrooms ? `${property.bedrooms} BHK` : '',
    property.type || '',
    ...areaParts(property),
    locationLine(property),
  ]
    .filter(Boolean)
    .join(' | ');
}

function signOff(input: ShareMessageInput): string {
  const base = input.audience === 'agent' ? 'Regards' : 'Best regards';
  const name = input.agentName ? `${base}, ${input.agentName}` : base;
  return input.agentPhone ? `${name}\n${input.agentPhone}` : name;
}

function intro(input: ShareMessageInput): string {
  if (input.audience === 'agent') {
    return 'Hi,\n\nSharing a listing from my inventory — happy to co-broke. Full specs below; the link has photos, map, and complete details (clean page, no inquiry forms):';
  }
  switch (input.tone) {
    case 'casual':
      return 'Hey!\n\nCheck out this property I found:';
    case 'friendly':
      return 'Hello! 👋\n\nI thought you might be interested in this property:';
    default:
      return 'Hi,\n\nI wanted to share a property listing that might interest you:';
  }
}

function outro(input: ShareMessageInput): string {
  if (input.audience === 'agent') return '';
  switch (input.tone) {
    case 'casual':
      return 'Let me know what you think!';
    case 'friendly':
      return "Happy to help if you'd like to know more!";
    default:
      return 'Feel free to reach out if you have any questions.';
  }
}

/** The "everything in one message" body — every filled field, capped
 *  lists, WhatsApp * formatting. */
/** `withMap: false` holds the map link back so the caller can place it
 *  AFTER the showcase link. WhatsApp previews the FIRST url in a
 *  message, so a map line above the listing link meant the share
 *  arrived carrying a Google Maps card instead of the property. */
function completeBody(
  property: Property,
  currency: string,
  opts: { withMap?: boolean } = {}
): string {
  const { withMap = true } = opts;
  const lines: string[] = [];
  lines.push(`🏡 *${property.title}*`);
  if (property.project) lines.push(`🏢 ${property.project}`);

  const loc = locationLine(property);
  if (loc) lines.push(`📍 ${loc}`);

  lines.push(`💰 *${priceLine(property, currency)}*`);

  const physical = [
    property.bedrooms ? `${property.bedrooms} BHK` : '',
    property.bathrooms ? `${property.bathrooms} Bath` : '',
    ...areaParts(property),
    property.super_built_area
      ? `${property.super_built_area} super built-up`
      : '',
    property.dimensions || '',
    floorLabel(property) || '',
    property.facing_direction ? `${property.facing_direction} facing` : '',
    property.road_width
      ? `${property.road_width} ${property.road_width_unit || 'ft'} road`
      : '',
  ].filter(Boolean);
  if (property.type || physical.length > 0) {
    lines.push(
      `📐 ${[property.type, ...physical].filter(Boolean).join(' · ')}`
    );
  }

  if (
    property.listing_type === 'Rent' ||
    property.listing_type === 'Built to Suit'
  ) {
    const terms = [
      property.advance
        ? `Advance ${formatShareAmount(property.advance, currency)}`
        : '',
      property.gst ? 'GST applicable' : '',
    ].filter(Boolean);
    if (terms.length > 0) lines.push(`📋 ${terms.join(' · ')}`);
  }

  const features = (property.features || []).filter(Boolean).slice(0, 6);
  if (features.length > 0) lines.push(`✨ ${features.join(' | ')}`);

  const highlights = (property.nearby_highlights || [])
    .filter(Boolean)
    .slice(0, 5);
  if (highlights.length > 0) lines.push(`🚩 Nearby: ${highlights.join(' | ')}`);

  if (property.rental_income) {
    lines.push(
      `📈 Rental income: ${formatShareAmount(property.rental_income, currency)}/mo${property.roi ? ` (~${property.roi}% ROI)` : ''}`
    );
  }

  if (withMap && property.google_map_link && !isLocationGuarded(property)) {
    lines.push(`🗺 Map: ${property.google_map_link}`);
  }

  return lines.join('\n');
}

/**
 * The confidentiality note that replaces the body of a teaser-gated
 * share. Two things make it work, and both are deliberate:
 *
 * 1. It names the OWNER as the source of the restriction. A buyer reads
 *    an unexplained wall as the agent hiding something, and reads an
 *    owner's confidentiality undertaking as professionalism. It is also
 *    simply true — that is why the listing is gated.
 * 2. Every restriction is paired with the one tap through it, so the
 *    gate reads as a courtesy rather than an obstacle.
 *
 * The co-broker variant additionally says the link is attributed. That
 * is the honest deterrent: they learn attribution exists BEFORE they
 * forward it, which is the whole point of watermarking what it opens.
 */
export function confidentialityNote(
  audience: ShareAudience,
  ttlLabel?: string
): string {
  const validity = ttlLabel ? ` for ${ttlLabel}` : '';
  if (audience === 'agent') {
    return (
      `🔒 *Sharing this off-market.* The owner's condition is that the address, ` +
      `photographs and exact price stay out of circulation.\n` +
      `Your link opens${validity} and is tagged to you. If your client needs the ` +
      `full file, request it through the link and I'll approve it.`
    );
  }
  return (
    `🔒 The owner has asked us to keep this property confidential — it is not ` +
    `listed publicly, so the address, photographs and exact price aren't on the page.\n` +
    `Tap *Request full details* on the link and I'll open it for you straight away.`
  );
}

export function buildPropertyShareMessage(input: ShareMessageInput): string {
  const { property, url, detail } = input;
  const currency = input.currency || 'INR';

  // A gated listing is gated in the MESSAGE too. Pasting the specs into
  // WhatsApp and then withholding them on the page protects nothing —
  // the message is the more forwardable of the two.
  if (isTeaserGated(property)) {
    const band = priceBand(property.price);
    return [
      intro(input),
      `*${teaserTitle(property)}*${band ? `\n💰 Guide price *${band}*` : ''}`,
      confidentialityNote(input.audience, input.grantTtlLabel),
      `🔗 ${url}`,
      [outro(input), signOff(input)].filter(Boolean).join('\n\n'),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (detail === 'quick') {
    return [
      intro(input),
      `*${property.title}*\n💰 *${priceLine(property, currency)}*`,
      `📸 Photos & full details:\n${url}`,
      [outro(input), signOff(input)].filter(Boolean).join('\n\n'),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (detail === 'complete') {
    const mapLine =
      property.google_map_link && !isLocationGuarded(property)
        ? `🗺 Map: ${property.google_map_link}`
        : '';
    return [
      intro(input),
      completeBody(property, currency, { withMap: false }),
      `📸 Photos & full details:\n${url}`,
      mapLine,
      [outro(input), signOff(input)].filter(Boolean).join('\n\n'),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  const specs = specsLine(property);
  return [
    intro(input),
    `*${property.title}*\n${specs ? `${specs}\n` : ''}💰 *${priceLine(property, currency)}*`,
    `📸 Photos & full details:\n${url}`,
    [outro(input), signOff(input)].filter(Boolean).join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Origin for public showcase links. When the account has a showcase
 * subdomain, links must carry it (`aryavartaventures.convoreal.com`)
 * instead of whatever host the dashboard tab happens to be on —
 * otherwise shared links land on the bare marketing domain.
 */
export function showcaseOriginForHost(
  host: string,
  protocol: string,
  subdomain?: string | null
): string {
  if (!subdomain) return `${protocol}//${host}`;
  const parts = host.split('.');
  const base =
    parts.length <= 2 ||
    host.includes('localhost') ||
    /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(host)
      ? host
      : parts.slice(1).join('.');
  return `${protocol}//${subdomain}.${base}`;
}

/**
 * The account's showcase base as a full URL: its own subdomain when it
 * has one, otherwise the site with `?ref=<account>` so the catalog
 * knows whose listings to render.
 *
 * Takes the site URL rather than reading the environment so it stays
 * pure and works from a route handler, a client component or the
 * mobile bundle — each of which reaches the same origin differently.
 */
export function showcaseBaseUrl(
  siteUrl: string,
  subdomain: string | null,
  accountId: string | null
): string {
  const site = new URL(siteUrl);
  const url = new URL(
    showcaseOriginForHost(site.host, site.protocol, subdomain)
  );
  if (!subdomain && accountId) url.searchParams.set('ref', accountId);
  return url.toString();
}

/** The part of a property a showcase link actually needs — callers
 *  holding a narrower row (the webhook's PropertyRow) can link too. */
export type ShowcaseLinkProperty = Pick<Property, 'id'> & {
  property_code?: string | null;
};

/** Append `property_id` to the account's showcase base, preserving any
 *  query params (`?ref=` when there's no subdomain). */
export function propertyShowcaseUrl(
  baseUrl: string,
  property: ShowcaseLinkProperty
): string {
  const id = property.property_code || property.id;
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}property_id=${encodeURIComponent(id)}`;
}

/**
 * Post-approval "details reveal" for the lead's own inquiry: the same
 * complete-detail body a 'complete' share carries, plus the exact
 * address and the property's showcase link. Sent through the Engine
 * inside the 24-hour window and via a wa.me deep link outside it.
 */
export function buildInquiryDetailsMessage(input: {
  property: Property;
  url: string;
  currency?: string;
}): string {
  const { property, url } = input;
  const currency = input.currency || 'INR';
  const body = [completeBody(property, currency, { withMap: false })];
  if (property.location && locationLine(property) !== property.location) {
    body.push(`📍 *Exact Address:* ${property.location}`);
  }
  // Same rule as the share message: the map link goes below the
  // showcase link, never above it.
  const mapLine = property.google_map_link
    ? `🗺 Map: ${property.google_map_link}`
    : '';
  // The details of an under-contract listing go out with its status,
  // or the buyer's next question is "is this available?" to a thread
  // that just told them it is not.
  return appendListingStatusNote(
    [
      `Here are the complete details for the property "${property.title}" you inquired about:`,
      body.join('\n'),
      `📸 Photos & full details:\n${url}`,
      mapLine,
    ]
      .filter(Boolean)
      .join('\n\n'),
    property.status,
    property.listing_type
  );
}

/**
 * The property block that rides along with an approved location reveal.
 * The approval is the moment the seeker is allowed the whole file, so
 * the message carries the specs, the exact address and the same map pin
 * the reveal page shows — resolved through `propertyMapPin`, not the
 * raw stored link, so WhatsApp and the page never disagree about where
 * the property is. The map URL is returned separately because it must
 * be placed BELOW the reveal link: WhatsApp previews the first URL in a
 * message.
 */
export function buildRevealDetails(input: {
  property: Property;
  currency?: string;
}): { body: string; mapUrl: string | null; exactAddress: string | null } {
  const { property } = input;
  const currency = input.currency || 'INR';
  const lines = [completeBody(property, currency, { withMap: false })];
  const exactAddress =
    property.location && locationLine(property) !== property.location
      ? property.location
      : null;
  if (exactAddress) lines.push(`📍 *Exact Address:* ${exactAddress}`);
  return {
    body: lines.join('\n'),
    mapUrl: propertyMapPin(property)?.mapUrl ?? null,
    exactAddress,
  };
}

/**
 * The two single-line facts the `location_reveal` template carries.
 *
 * The template path is what delivers an approved reveal once the
 * seeker's 24-hour window has closed, and it used to send nothing but
 * the link. It cannot send the multi-line block `buildRevealDetails`
 * builds: Meta rejects a parameter containing a newline, which is why
 * `sanitizeTemplateParam` collapses whitespace. So the same facts are
 * flattened onto two lines the template renders behind emoji labels.
 *
 * Both are guaranteed non-empty — Meta rejects an empty parameter —
 * and the fallbacks are honest rather than decorative: a listing with
 * no specs says so, and an address falls back to the locality.
 */
export function buildRevealTemplateFacts(input: {
  property: Property;
  currency?: string;
}): { specs: string; address: string } {
  const { property } = input;
  const currency = input.currency || 'INR';
  const specs = [
    property.type || '',
    property.bedrooms ? `${property.bedrooms} BHK` : '',
    ...areaParts(property),
    property.dimensions || '',
    floorLabel(property) || '',
    property.facing_direction ? `${property.facing_direction} facing` : '',
    priceLine(property, currency),
  ]
    .filter(Boolean)
    .join(' · ');
  const address = property.location?.trim() || locationLine(property);
  return {
    specs: specs || 'Full details on the link below',
    address: address || 'Address on the link below',
  };
}

// ── External share targets ──────────────────────────────────────
// Deep links that open the target app with the message pre-filled.
// The message already contains the property URL, so WhatsApp/SMS
// take just the text; Telegram wants url+text split.

export interface ShareTargetLinks {
  whatsapp: string;
  telegram: string;
  email: string;
  sms: string;
}

export function buildShareTargets(
  message: string,
  url: string,
  title: string
): ShareTargetLinks {
  const text = encodeURIComponent(message);
  return {
    whatsapp: `https://wa.me/?text=${text}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${text}`,
    email: `mailto:?subject=${encodeURIComponent(title)}&body=${text}`,
    sms: `sms:?&body=${text}`,
  };
}
