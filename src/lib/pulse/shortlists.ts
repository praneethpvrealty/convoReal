import { formatInrCompact } from '../format/currency';
import {
  describePulseEnquiry,
  nextPulseEnquiryCursor,
  type PulseEnquiryCursor,
  type PulseEnquiryRow,
} from './enquiries';

export const PULSE_SHORTLIST_EVENT_PAGE = 500;
export const PULSE_SHORTLIST_SELECT =
  'id, created_at, metadata, property:properties(id, title, property_code, price, rent_per_month, status, images)';

export interface PulseShortlistTarget {
  contactId: string | null;
  eventId: string;
}

interface PulseShortlistProperty {
  id: string;
  title: string | null;
  property_code: string | null;
  price: number | null;
  rent_per_month: number | null;
  status: string | null;
  images: string[] | null;
}

export interface PulseShortlistEvent {
  id: string;
  created_at: string;
  metadata: Record<string, unknown> | null;
  property: PulseShortlistProperty | PulseShortlistProperty[] | null;
}

export interface PulseShortlistItem {
  propertyId: string;
  title: string;
  code: string | null;
  price: string | null;
  status: string | null;
  image: string | null;
  at: string;
  removed: boolean;
}

export interface PulseEnquiryGroup {
  key: string;
  row: PulseEnquiryRow;
  rows: PulseEnquiryRow[];
}

function shortlistVisitorKey(row: PulseEnquiryRow): string | null {
  if (row.kind !== 'shortlist') return null;
  if (row.contact_id) return `contact:${row.contact_id}`;
  const session = row.detail.session_key;
  return typeof session === 'string' && session ? `session:${session}` : null;
}

export function groupPulseShortlists(
  rows: PulseEnquiryRow[]
): PulseEnquiryGroup[] {
  const groups: PulseEnquiryGroup[] = [];
  const byVisitor = new Map<string, PulseEnquiryGroup>();
  for (const row of rows) {
    const visitor = shortlistVisitorKey(row);
    const existing = visitor ? byVisitor.get(visitor) : undefined;
    if (existing) {
      existing.rows.push(row);
      continue;
    }
    const group = { key: `${row.kind}:${row.id}`, row, rows: [row] };
    groups.push(group);
    if (visitor) byVisitor.set(visitor, group);
  }
  return groups;
}

export async function pulseEnquiryGroupRows(
  group: PulseEnquiryGroup,
  loadPage: (cursor: PulseEnquiryCursor) => Promise<PulseEnquiryRow[]>
): Promise<PulseEnquiryRow[]> {
  const visitor = shortlistVisitorKey(group.row);
  if (!visitor) return group.rows;
  const rows = [group.row];
  let cursor: PulseEnquiryCursor | null = {
    before: group.row.occurred_at,
    beforeId: group.row.id,
  };
  while (cursor) {
    const page: PulseEnquiryRow[] = await loadPage(cursor);
    rows.push(...page.filter((row) => shortlistVisitorKey(row) === visitor));
    cursor = nextPulseEnquiryCursor(page);
  }
  return rows;
}

export async function loadPulseShortlistEvents(
  loadPage: (from: number, to: number) => Promise<PulseShortlistEvent[]>
): Promise<PulseShortlistEvent[]> {
  const events: PulseShortlistEvent[] = [];
  for (let from = 0; ; from += PULSE_SHORTLIST_EVENT_PAGE) {
    const page = await loadPage(from, from + PULSE_SHORTLIST_EVENT_PAGE - 1);
    events.push(...page);
    if (page.length < PULSE_SHORTLIST_EVENT_PAGE) return events;
  }
}

function shortlistedProperties(group: PulseEnquiryGroup): PulseEnquiryRow[] {
  const seen = new Set<string>();
  return group.rows.filter((row) => {
    const key = row.property_id ?? row.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function describePulseEnquiryGroup(group: PulseEnquiryGroup): string {
  const listed = shortlistedProperties(group);
  if (listed.length < 2) return describePulseEnquiry(group.row);
  const titles = listed
    .slice(0, 2)
    .map((row) => row.property_title || 'a listing');
  const more = listed.length - titles.length;
  return `Shortlisted ${listed.length} properties: ${
    more > 0 ? `${titles.join(', ')} and ${more} more` : titles.join(' and ')
  }.`;
}

export function pulseEnquiryGroupCode(group: PulseEnquiryGroup): string | null {
  return shortlistedProperties(group).length < 2
    ? group.row.property_code
    : null;
}

export async function settlePulseArchive(
  writes: Promise<void>[]
): Promise<void> {
  const failed = (await Promise.allSettled(writes)).find(
    (result) => result.status === 'rejected'
  );
  if (failed) throw failed.reason;
}

export function pulseShortlistTarget(
  row: PulseEnquiryRow
): PulseShortlistTarget | null {
  return row.kind === 'shortlist'
    ? { contactId: row.contact_id, eventId: row.id }
    : null;
}

function shortlistPrice(property: PulseShortlistProperty): string | null {
  const price = Number(property.price);
  if (price > 0) return formatInrCompact(price);
  const rent = Number(property.rent_per_month);
  return rent > 0 ? `${formatInrCompact(rent)}/month` : null;
}

export function pulseShortlistItems(
  newestFirst: PulseShortlistEvent[]
): PulseShortlistItem[] {
  const items = new Map<string, PulseShortlistItem>();
  for (const event of newestFirst) {
    const property = Array.isArray(event.property)
      ? event.property[0]
      : event.property;
    if (!property || items.has(property.id)) continue;
    items.set(property.id, {
      propertyId: property.id,
      title: property.title || property.property_code || 'Untitled property',
      code: property.property_code,
      price: shortlistPrice(property),
      status: property.status,
      image: property.images?.[0] ?? null,
      at: event.created_at,
      removed: event.metadata?.action === 'remove',
    });
  }
  const all = [...items.values()];
  return [
    ...all.filter((item) => !item.removed),
    ...all.filter((item) => item.removed),
  ];
}

export function pulseShortlistSummary(items: PulseShortlistItem[]): string {
  const current = items.filter((item) => !item.removed).length;
  const removed = items.length - current;
  const shown =
    current === 0
      ? 'Nothing on their shortlist now'
      : `${current} ${current === 1 ? 'property' : 'properties'} shortlisted`;
  return removed ? `${shown} · ${removed} removed` : shown;
}

export function pulseShortlistItemDetail(item: PulseShortlistItem): string {
  return [
    item.code,
    item.price,
    item.status && item.status !== 'Available' ? item.status : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
