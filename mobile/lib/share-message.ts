// Port of the web's src/lib/share-message-builder.ts — one place
// that composes the outbound "send this listing" text, so a message
// drafted on mobile is byte-identical to the web share dialog's.
//
// Detail levels:
//   quick    — title + price + link (a teaser)
//   standard — headline specs line + price + link
//   complete — every filled field, WhatsApp-formatted.

import type { Property } from '@/lib/types';
import { propertyMapPin } from '@/lib/map-links';
import { formatCurrency } from '@shared/lib/format/currency';
import { floorLabel } from '@shared/lib/inventory/floor-label';
import { isLocationGuarded } from '@shared/lib/inventory/location-privacy';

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
  grantTtlLabel?: string;
}

// ── Showcase gating (migration 254) ─────────────────────────────
// Ported from src/lib/inventory/showcase-visibility.ts rather than
// imported: that module reaches into the location guard, which pulls in
// the web's auth and property-options trees. These three are pure and
// small, and the parity test in src/lib/mobile-parity.test.ts is what
// keeps them honest.

const LAKH = 100_000;
const CRORE = 10_000_000;

function isTeaserGated(p: { showcase_visibility?: string | null }): boolean {
  return p.showcase_visibility === 'teaser';
}

function localityLabelFor(p: {
  sublocality?: string | null;
  city?: string | null;
  state?: string | null;
}): string {
  const bits = [p.sublocality, p.city].filter(Boolean);
  if (bits.length > 0) return bits.join(', ');
  return p.state || 'Location available on request';
}

function formatBandEdge(value: number): string {
  if (value >= CRORE) {
    const cr = value / CRORE;
    return `₹${Number.isInteger(cr) ? cr : cr.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} Cr`;
  }
  return `₹${Math.round(value / LAKH)} L`;
}

function priceBand(price?: number | null): string | null {
  if (!price || price <= 0) return null;
  const step =
    price >= CRORE ? CRORE / 2 : price >= LAKH * 50 ? LAKH * 25 : LAKH * 10;
  const lower = Math.floor(price / step) * step;
  return `${formatBandEdge(lower)} – ${formatBandEdge(lower + step)}`;
}

function teaserTitle(p: {
  type?: string | null;
  bedrooms?: number | null;
  sublocality?: string | null;
  city?: string | null;
  state?: string | null;
}): string {
  const bhk = p.bedrooms && p.bedrooms > 0 ? `${p.bedrooms} BHK ` : '';
  return `${bhk}${p.type || 'Property'} in ${localityLabelFor(p)}`;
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
 * Port of the web's confidentialityNote. Kept byte-identical: a buyer
 * who gets the listing from the app and the follow-up from the desktop
 * dashboard must not read two different accounts of why it is gated.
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

  // A gated listing is gated in the MESSAGE too — the message is the
  // more forwardable of the two.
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
 * Takes the site URL rather than reading it, so the same function works
 * from the server, the browser and this bundle — each of which reaches
 * the origin differently.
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

/** Append `property_id` to the account's showcase base, preserving any
 *  query params (getShowcaseUrl adds `?ref=` when there's no subdomain). */
export function propertyShowcaseUrl(
  baseUrl: string,
  property: Property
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
  return [
    `Here are the complete details for the property "${property.title}" you inquired about:`,
    body.join('\n'),
    `📸 Photos & full details:\n${url}`,
    property.google_map_link ? `🗺 Map: ${property.google_map_link}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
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
 * Meta rejects a parameter containing a newline, so the multi-line
 * block `buildRevealDetails` builds cannot be sent through a template —
 * the same facts are flattened onto two lines instead. Both are
 * guaranteed non-empty, because Meta rejects an empty parameter.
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

/**
 * Multi-property "shortlist" message an agent sends into an existing
 * WhatsApp chat — a greeting, each option as a numbered compact block
 * (title · specs · price · showcase link), and a sign-off. Reuses the
 * same spec/price formatting as the single-property share.
 */
export function buildShortlistMessage(input: {
  properties: Property[];
  baseUrl: string;
  contactName?: string;
  agentName?: string;
  agentPhone?: string;
  currency?: string;
}): string {
  const { properties, baseUrl, contactName, agentName, agentPhone } = input;
  const currency = input.currency || 'INR';
  const count = properties.length;
  const greeting = contactName ? `Hi ${contactName},` : 'Hi,';
  const header = `${greeting}\n\nBased on your requirements, here ${
    count === 1 ? 'is a property' : `are ${count} options`
  } I've shortlisted for you:`;

  const blocks = properties.map((property, i) => {
    const specs = specsLine(property);
    return [
      `*${i + 1}. ${property.title}*`,
      specs || '',
      `💰 *${priceLine(property, currency)}*`,
      `📸 ${propertyShowcaseUrl(baseUrl, property)}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

  const base = agentName ? `Best regards, ${agentName}` : 'Best regards';
  const sign = agentPhone ? `${base}\n${agentPhone}` : base;

  return [
    header,
    ...blocks,
    "Let me know which ones you'd like to explore — happy to arrange a visit.",
    sign,
  ].join('\n\n');
}

/**
 * Personalize the leading greeting with the recipient's first name once
 * a contact is chosen — "Hi," → "Hi Anand,", "Hey!" → "Hey Anand!",
 * "Hello! 👋" → "Hello Anand! 👋". Applied to the current draft at send
 * time so the agent's edits are preserved; a no-match (edited greeting)
 * returns the message untouched.
 */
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

/** Name to greet by: the full name minus any leading honorific, so
 *  "Mr Jitender Kothari" greets as "Jitender Kothari" and "KP Anand" as
 *  "KP Anand". An earned title stays: "Dr Subbaiha" greets as
 *  "Dr Subbaiha". Falls back to the raw name when it is only an honorific. */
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

export function addRecipientGreeting(
  message: string,
  name?: string | null
): string {
  const greetName = greetingName(name);
  if (!greetName) return message;
  return message.replace(
    /^(Hi|Hey|Hello)([!,])( 👋)?/,
    (_m, word, punct, wave) => `${word} ${greetName}${punct}${wave ?? ''}`
  );
}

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
