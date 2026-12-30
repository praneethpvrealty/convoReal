/**
 * The Pulse "Enquiries & requests" feed: everything a showcase visitor
 * asked for, in one list. Pure — the mobile app imports it through
 * `@shared/`, so no package, alias or Node import may appear here.
 *
 * Rows come from `pulse_enquiries` (migration 20261109101500) newest
 * first in keyset pages, the same shape as the activity feed.
 */

export const PULSE_ENQUIRY_PAGE_SIZE = 40;
export const PULSE_ENQUIRY_COUNT_DAYS = 30;
/** How long an enquiry, shortlist, WhatsApp tap, high rating or answered
 *  check-in keeps its follow-up flag. A pending request keeps it until
 *  it is decided. */
export const PULSE_ENQUIRY_FRESH_MS = 48 * 60 * 60 * 1000;

/** The bulk action clears enquiries with no activity for this long. A
 *  request still awaiting a decision is never cleared by it. */
export const PULSE_ENQUIRY_ARCHIVE_AFTER_DAYS = 30;

export type PulseEnquiryKind =
  | 'gate_lead'
  | 'enquiry'
  | 'location_request'
  | 'document_request'
  | 'rating'
  | 'shortlist'
  | 'whatsapp_tap'
  | 'check_in';

export const PULSE_ENQUIRY_KINDS: PulseEnquiryKind[] = [
  'gate_lead',
  'enquiry',
  'location_request',
  'document_request',
  'rating',
  'shortlist',
  'whatsapp_tap',
  'check_in',
];

export interface PulseEnquiryRow {
  kind: PulseEnquiryKind;
  id: string;
  occurred_at: string;
  contact_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  property_id: string | null;
  property_title: string | null;
  property_code: string | null;
  detail: Record<string, unknown>;
}

export interface PulseEnquiryCursor {
  before: string;
  beforeId: string;
}

export type PulseEnquiryFilter = 'all' | PulseEnquiryKind;

export const PULSE_ENQUIRY_FILTERS: Array<{
  key: PulseEnquiryFilter;
  label: string;
}> = [
  { key: 'all', label: 'Everything' },
  { key: 'gate_lead', label: 'Gate leads' },
  { key: 'enquiry', label: 'Enquiries' },
  { key: 'location_request', label: 'Location requests' },
  { key: 'document_request', label: 'Document requests' },
  { key: 'rating', label: 'Ratings' },
  { key: 'shortlist', label: 'Shortlists' },
  { key: 'whatsapp_tap', label: 'WhatsApp taps' },
  { key: 'check_in', label: 'Check-ins' },
];

export const PULSE_ENQUIRY_KIND_LABELS: Record<PulseEnquiryKind, string> = {
  gate_lead: 'Gate leads',
  enquiry: 'Enquiries',
  location_request: 'Location requests',
  document_request: 'Document requests',
  rating: 'Ratings',
  shortlist: 'Shortlists',
  whatsapp_tap: 'WhatsApp taps',
  check_in: 'Check-ins sent',
};

const CHECK_IN_REPLY_LABELS: Record<string, string> = {
  visit: 'Book a visit',
  callback: 'Call me back',
  not_for_me: 'Not for me',
};

const MISS_REASON_LABELS: Record<string, string> = {
  budget: 'budget',
  location: 'location',
  property_type: 'property type',
  size: 'size or layout',
  other: 'other',
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Who asked: the contact when known, else the name or number typed on
 *  the request, else a guest labelled by the session it came from. */
export function pulseEnquiryVisitor(row: PulseEnquiryRow): {
  label: string;
  identified: boolean;
} {
  if (row.contact_id && (row.contact_name || row.contact_phone)) {
    return {
      label: row.contact_name || row.contact_phone || 'Contact',
      identified: true,
    };
  }
  if (row.detail.identity_protected === true) {
    return {
      label: 'Co-broker’s client (identity protected)',
      identified: false,
    };
  }
  const requester =
    text(row.detail.requester_name) || text(row.detail.requester_phone);
  if (requester) return { label: requester, identified: false };
  const session = text(row.detail.session_key);
  return {
    label: session ? `Anonymous Guest · ${session}` : 'Anonymous Guest',
    identified: false,
  };
}

/** One sentence per row, in the words the agent reads in the feed. */
export function describePulseEnquiry(row: PulseEnquiryRow): string {
  const listing = row.property_title || 'a listing';
  switch (row.kind) {
    case 'gate_lead':
      return text(row.detail.source) === 'Showcase share'
        ? `Gave their details to share ${listing} — found the showcase through search or a direct visit.`
        : `Gave their details to keep viewing, opening ${listing} — found the showcase through search or a direct visit.`;
    case 'enquiry': {
      const source = text(row.detail.source);
      return source
        ? `Enquired about ${listing} via ${source}.`
        : `Enquired about ${listing}.`;
    }
    case 'location_request': {
      const status = text(row.detail.status);
      const suffix =
        status === 'approved'
          ? ' — approved.'
          : status === 'rejected'
            ? ' — declined.'
            : status === 'expired'
              ? ' — expired unanswered.'
              : ' — awaiting approval.';
      return `Requested the exact location of ${listing}${suffix}`;
    }
    case 'document_request': {
      const status = text(row.detail.status);
      const suffix =
        status === 'approved'
          ? ' — approved.'
          : status === 'rejected'
            ? ' — declined.'
            : ' — awaiting approval.';
      return `Requested the documents for ${listing}${suffix}`;
    }
    case 'rating': {
      const rating = Number(row.detail.rating);
      const reasons = Array.isArray(row.detail.miss_reasons)
        ? row.detail.miss_reasons
            .map((reason) => MISS_REASON_LABELS[String(reason)] ?? null)
            .filter((reason): reason is string => reason !== null)
        : [];
      const base = `Rated ${listing} ${Number.isFinite(rating) ? rating : '?'}/10`;
      return reasons.length
        ? `${base} — missed on ${reasons.join(', ')}.`
        : `${base}.`;
    }
    case 'shortlist':
      return `Shortlisted ${listing}.`;
    case 'whatsapp_tap':
      return row.detail.shortlist === true
        ? `Sent their shortlist including ${listing} on WhatsApp.`
        : `Tapped WhatsApp on ${listing}.`;
    case 'check_in': {
      const response = text(row.detail.response);
      return response
        ? `Check-in sent after viewing ${listing} — replied "${CHECK_IN_REPLY_LABELS[response] ?? response}".`
        : `Check-in sent after viewing ${listing} — no reply yet.`;
    }
  }
}

/** A fresh high rating, shortlist, WhatsApp tap, enquiry or reply to a
 *  check-in deserves a follow-up today, and a pending request does until
 *  it is decided; a declined request, a low rating or anything older
 *  than the freshness window does not. */
export function pulseEnquiryIsHot(
  row: PulseEnquiryRow,
  now: Date = new Date()
): boolean {
  switch (row.kind) {
    case 'location_request':
    case 'document_request':
      return text(row.detail.status) === 'pending';
    default:
      break;
  }
  const freshFrom =
    row.kind === 'check_in'
      ? (text(row.detail.responded_at) ?? row.occurred_at)
      : row.occurred_at;
  const age = now.getTime() - new Date(freshFrom).getTime();
  if (!Number.isFinite(age) || age > PULSE_ENQUIRY_FRESH_MS) return false;
  switch (row.kind) {
    case 'rating':
      return Number(row.detail.rating) >= 7;
    case 'shortlist':
    case 'whatsapp_tap':
    case 'enquiry':
    case 'gate_lead':
      return true;
    case 'check_in': {
      const response = text(row.detail.response);
      return Boolean(response) && response !== 'not_for_me';
    }
    default:
      return false;
  }
}

export function filterPulseEnquiries(
  rows: PulseEnquiryRow[],
  filter: PulseEnquiryFilter
): PulseEnquiryRow[] {
  return filter === 'all' ? rows : rows.filter((row) => row.kind === filter);
}

/** The cursor for the page after `rows`, or null once a short page says
 *  the feed is exhausted. It carries the id as well as the time: rows
 *  filed in one transaction share a timestamp, and a page boundary that
 *  fell inside such a batch would otherwise skip the rest of it. */
export function nextPulseEnquiryCursor(
  rows: Array<Pick<PulseEnquiryRow, 'occurred_at' | 'id'>>
): PulseEnquiryCursor | null {
  if (rows.length < PULSE_ENQUIRY_PAGE_SIZE) return null;
  const last = rows[rows.length - 1];
  return last ? { before: last.occurred_at, beforeId: last.id } : null;
}

export function pulseEnquiryArchiveBefore(now: Date = new Date()): string {
  return new Date(
    now.getTime() - PULSE_ENQUIRY_ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
}

export function pulseEnquiryArchiveOldPrompt(
  filter: PulseEnquiryFilter
): string {
  const what =
    filter === 'all'
      ? 'every enquiry and request'
      : `everything under ${PULSE_ENQUIRY_KIND_LABELS[filter]}`;
  return `Archive ${what} with no activity in the last ${PULSE_ENQUIRY_ARCHIVE_AFTER_DAYS} days? Requests still awaiting approval stay. This applies to your whole team, and you can restore each one from Archived.`;
}

export function pulseEnquiryEmptyText(
  filter: PulseEnquiryFilter,
  archived: boolean
): string {
  if (archived) return 'Nothing archived here';
  return filter === 'all'
    ? 'No active enquiries or requests. Any you archived are under Archived.'
    : 'Nothing active of this kind. Any you archived are under Archived.';
}

export function pulseEnquiryArchivedText(count: number): string {
  if (count === 0) return 'Nothing old enough to archive.';
  return `${count} ${count === 1 ? 'enquiry' : 'enquiries'} archived.`;
}

export function pulseEnquiryCountsSince(now: Date = new Date()): string {
  return new Date(
    now.getTime() - PULSE_ENQUIRY_COUNT_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
}

export function tallyPulseEnquiryCounts(
  rows: Array<{ kind: string; total: number | string }>
): Record<PulseEnquiryKind, number> {
  const counts = Object.fromEntries(
    PULSE_ENQUIRY_KINDS.map((kind) => [kind, 0])
  ) as Record<PulseEnquiryKind, number>;
  for (const row of rows) {
    if ((PULSE_ENQUIRY_KINDS as string[]).includes(row.kind))
      counts[row.kind as PulseEnquiryKind] = Number(row.total) || 0;
  }
  return counts;
}

export const GATE_SURFACES = ['viewing', 'share'] as const;
export type GateSurface = (typeof GATE_SURFACES)[number];
export const GATE_STEPS = ['shown', 'started', 'submitted'] as const;
export type GateStep = (typeof GATE_STEPS)[number];

/** Visitors (browser sessions) at each point of the showcase popup, over
 *  the same window as the enquiry tiles. */
export interface GateFunnel {
  shown: number;
  started: number;
  submitted: number;
  /** Typed something, then left without submitting. */
  abandoned: number;
  /** Saw the popup and left it blank. */
  untouched: number;
}

export interface GateFunnelRow extends Partial<
  Record<keyof GateFunnel, number | string | null>
> {
  surface: string;
}

const EMPTY: GateFunnel = {
  shown: 0,
  started: 0,
  submitted: 0,
  abandoned: 0,
  untouched: 0,
};

export function isGateSurface(value: unknown): value is GateSurface {
  return GATE_SURFACES.includes(value as GateSurface);
}

export function isGateStep(value: unknown): value is GateStep {
  return GATE_STEPS.includes(value as GateStep);
}

export function tallyGateFunnel(
  rows: GateFunnelRow[]
): Record<GateSurface, GateFunnel> {
  const funnel: Record<GateSurface, GateFunnel> = {
    viewing: { ...EMPTY },
    share: { ...EMPTY },
  };
  for (const row of rows) {
    if (!isGateSurface(row.surface)) continue;
    for (const key of Object.keys(EMPTY) as Array<keyof GateFunnel>)
      funnel[row.surface][key] = Number(row[key]) || 0;
  }
  return funnel;
}

export function gateConversion(funnel: GateFunnel): string {
  if (funnel.shown === 0) return '—';
  return `${Math.round((funnel.submitted / funnel.shown) * 100)}%`;
}

export const GATE_SURFACE_LABELS: Record<GateSurface, string> = {
  viewing: 'Viewing popup',
  share: 'Share dialog',
};

export const GATE_FUNNEL_COLUMNS: Array<{
  key: keyof GateFunnel;
  label: string;
}> = [
  { key: 'shown', label: 'Shown' },
  { key: 'started', label: 'Started filling' },
  { key: 'submitted', label: 'Submitted' },
  { key: 'abandoned', label: 'Typed, not submitted' },
  { key: 'untouched', label: 'Left blank' },
];
