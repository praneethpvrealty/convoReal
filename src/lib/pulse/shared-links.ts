/**
 * Pulse's Shared links view (PLS-017): the row shape, paging and wording,
 * shared at runtime by web and mobile. The mobile app bundles this file
 * through `@shared/`, so it must stay free of imports.
 */

export const PULSE_SHARED_LINKS_PAGE_SIZE = 30;

export interface PulseSharedLinkListing {
  property_id: string;
  title: string | null;
  property_code: string | null;
  views: number;
  dwell_ms: number;
  photo_opens: number;
  map_taps: number;
  whatsapp_taps: number;
}

export interface PulseSharedLinkRow {
  id: string;
  created_at: string;
  label: string | null;
  contact_id: string | null;
  /** Null beside a contact_id: a contact this member may not see. */
  contact_name: string | null;
  contact_phone: string | null;
  listings_shared: number;
  /** The person it was shared with has opened it on a device known as theirs. */
  opened_by_recipient: boolean;
  visitors: number;
  other_visitors: number;
  /** Opens, time and listings are the recipient's once they have visited,
   *  and every visitor's until then. */
  opens: number;
  dwell_ms: number;
  first_opened_at: string | null;
  last_opened_at: string | null;
  known_visitors: Array<{ id: string; name: string | null }>;
  listings: PulseSharedLinkListing[];
}

export interface PulseSharedLinkCursor {
  before: string;
  beforeId: string;
}

export function nextPulseSharedLinkCursor(
  rows: ReadonlyArray<Pick<PulseSharedLinkRow, 'id' | 'created_at'>>,
  pageSize: number = PULSE_SHARED_LINKS_PAGE_SIZE
): PulseSharedLinkCursor | null {
  if (rows.length < pageSize) return null;
  const last = rows[rows.length - 1];
  return { before: last.created_at, beforeId: last.id };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "45s", "2m 10s", "1h 5m"; empty when no time was recorded. */
export function formatTimeSpent(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (!(seconds > 0)) return '';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = seconds % 60;
    return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

/** What was shared, as the member knows it. */
export function sharedLinkTitle(row: PulseSharedLinkRow): string {
  return (
    row.label ||
    (row.listings_shared > 0
      ? plural(row.listings_shared, 'listing', 'listings')
      : 'Showcase link')
  );
}

/** Who the share was for, as this member may know them. */
export function sharedLinkRecipient(
  row: Pick<PulseSharedLinkRow, 'contact_id' | 'contact_name'>
): string {
  if (!row.contact_id) return 'No person chosen';
  return row.contact_name || 'A contact you can’t see';
}

/** The contact to open from the row; null when there is none to open. */
export function sharedLinkContactId(
  row: Pick<PulseSharedLinkRow, 'contact_id' | 'contact_name'>
): string | null {
  return row.contact_name ? row.contact_id : null;
}

export type SharedLinkState = 'waiting' | 'opened' | 'elsewhere';

/**
 * A link made for a person counts as opened only when that person's own
 * device opened it. Any other device is said as that, because a link is
 * forwarded as easily as it is opened.
 */
export function sharedLinkState(row: PulseSharedLinkRow): SharedLinkState {
  if (row.visitors === 0) return 'waiting';
  return row.contact_id && !row.opened_by_recipient ? 'elsewhere' : 'opened';
}

/** "Opened 3 times · last 5m ago". */
export function sharedLinkStatus(
  row: PulseSharedLinkRow,
  timeAgo: (iso: string) => string
): string {
  const state = sharedLinkState(row);
  if (state === 'waiting') return 'Not opened yet';
  const when = row.last_opened_at
    ? timeAgo(row.last_opened_at).replace(/^Just now$/, 'just now')
    : '';
  if (state === 'elsewhere') {
    return `Opened on ${row.visitors === 1 ? 'another device' : `${row.visitors} other devices`} · last ${when}`;
  }
  if (!row.contact_id) {
    return `Opened by ${plural(row.visitors, 'visitor', 'visitors')} · last ${when}`;
  }
  return row.opens > 1
    ? `Opened ${row.opens} times · last ${when}`
    : `Opened ${when}`;
}

/** "3m 20s looking at 2 listings"; empty before anything is looked at. */
export function sharedLinkTimeSpent(row: PulseSharedLinkRow): string {
  const time = formatTimeSpent(row.dwell_ms);
  const viewed = row.listings.filter((listing) => listing.views > 0).length;
  if (!viewed) return '';
  const listings = plural(viewed, 'listing', 'listings');
  return time ? `${time} looking at ${listings}` : `Looked at ${listings}`;
}

/** Who else came in on the link, when that is worth saying. */
export function sharedLinkNote(row: PulseSharedLinkRow): string {
  const known = row.known_visitors
    .map((visitor) => visitor.name)
    .filter((name): name is string => Boolean(name));
  const names = known.length ? `Known visitors: ${known.join(', ')}.` : '';
  const state = sharedLinkState(row);
  if (state === 'elsewhere') {
    const who = row.contact_name || 'this contact';
    return `This may be ${who} on a new phone, or someone the link was forwarded to. ${names}`.trim();
  }
  if (state === 'opened' && row.contact_id && row.other_visitors > 0) {
    return `Also opened on ${plural(row.other_visitors, 'other device', 'other devices')}. ${names}`.trim();
  }
  return names;
}

/** "2m 10s · 2 views · photos · map · tapped WhatsApp". */
export function sharedLinkListingDetail(
  listing: PulseSharedLinkListing
): string {
  return [
    formatTimeSpent(listing.dwell_ms),
    listing.views > 0 ? plural(listing.views, 'view', 'views') : '',
    listing.photo_opens > 0 ? 'opened photos' : '',
    listing.map_taps > 0 ? 'opened map' : '',
    listing.whatsapp_taps > 0 ? 'tapped WhatsApp' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
