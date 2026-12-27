import {
  PULSE_FEED_PAGE_SIZE,
  PULSE_VIEWED_LISTINGS_LIMIT,
  pulseFeedCursorFilter,
  type PulseEvent,
  type PulseFeedCursor,
} from '@/lib/pulse-feed';
import { withAnalyticsTimeout } from '@/lib/analytics-request';
import { supabase } from '@/lib/supabase';
import {
  pulseListingPeriodDays,
  toPulseViewedListing,
  type PulseListingPeriod,
  type PulseListingSort,
  type PulseViewedListing,
  type PulseViewedListingRow,
} from '@shared/lib/pulse/viewed-listings';
import {
  PULSE_SHARED_LINKS_PAGE_SIZE,
  type PulseSharedLinkCursor,
  type PulseSharedLinkRow,
} from '@shared/lib/pulse/shared-links';

/**
 * Web parity: the Showcase Pulse page (src/lib/pulse/queries.ts). The
 * tiles, the viewed-listings ranking and the viewer roll-up come back
 * pre-aggregated from migration 172 rather than as raw event rows — a
 * phone should not download an account's whole clickstream to count it.
 */

export interface PulseStats {
  totalViews: number;
  uniqueSessions: number;
  avgDwellTimeSec: number;
}

export interface PulseViewer {
  contactId: string;
  name: string | null;
  phone: string | null;
  views: number;
  sessions: number;
  lastAt: string;
}

function one<T>(v: T | T[] | null | undefined): T | null {
  if (v === null || v === undefined) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export async function fetchPulseStats(accountId: string): Promise<PulseStats> {
  return withAnalyticsTimeout(
    fetchPulseStatsUnbounded(accountId),
    'Showcase Pulse stats'
  );
}

async function fetchPulseStatsUnbounded(
  accountId: string
): Promise<PulseStats> {
  const { data, error } = await supabase
    .rpc('pulse_stats', { p_account_id: accountId })
    .maybeSingle();
  if (error) throw error;
  const row = data as {
    total_views: number;
    unique_sessions: number;
    avg_dwell_sec: number;
  } | null;
  return {
    totalViews: row?.total_views ?? 0,
    uniqueSessions: row?.unique_sessions ?? 0,
    avgDwellTimeSec: row?.avg_dwell_sec ?? 0,
  };
}

export async function fetchPulseViewedListings(
  accountId: string,
  sort: PulseListingSort,
  period: PulseListingPeriod
): Promise<PulseViewedListing[]> {
  return withAnalyticsTimeout(
    fetchPulseViewedListingsUnbounded(accountId, sort, period),
    'Showcase Pulse viewed listings'
  );
}

async function fetchPulseViewedListingsUnbounded(
  accountId: string,
  sort: PulseListingSort,
  period: PulseListingPeriod
): Promise<PulseViewedListing[]> {
  const { data, error } = await supabase.rpc('pulse_viewed_listings', {
    p_account_id: accountId,
    p_sort: sort,
    p_days: pulseListingPeriodDays(period),
    p_limit: PULSE_VIEWED_LISTINGS_LIMIT,
  });
  if (error) throw error;
  return ((data ?? []) as PulseViewedListingRow[]).map(toPulseViewedListing);
}

/** Web parity: loadPulseSharedLinks in src/lib/pulse/shared-links-queries.ts. */
export async function fetchPulseSharedLinks(
  accountId: string,
  cursor: PulseSharedLinkCursor | null = null
): Promise<PulseSharedLinkRow[]> {
  return withAnalyticsTimeout(
    (async () => {
      const { data, error } = await supabase.rpc('pulse_shared_links', {
        p_account_id: accountId,
        p_before: cursor?.before ?? null,
        p_before_id: cursor?.beforeId ?? null,
        p_limit: PULSE_SHARED_LINKS_PAGE_SIZE,
      });
      if (error) throw error;
      return (data ?? []) as PulseSharedLinkRow[];
    })(),
    'Showcase Pulse shared links'
  );
}

/** Newest events first, one page at a time — the same pages the web timeline loads. */
export async function fetchPulseFeed(
  cursor: PulseFeedCursor | null = null,
  limit: number = PULSE_FEED_PAGE_SIZE
): Promise<PulseEvent[]> {
  return withAnalyticsTimeout(
    fetchPulseFeedUnbounded(cursor, limit),
    'Showcase Pulse activity'
  );
}

async function fetchPulseFeedUnbounded(
  cursor: PulseFeedCursor | null,
  limit: number
): Promise<PulseEvent[]> {
  let query = supabase
    .from('showcase_events')
    .select(
      'id, contact_id, via_contact_id, property_id, session_key, share_id, event_type, metadata, created_at, ' +
        'contact:contacts!showcase_events_contact_id_fkey(id, name, phone, name_tag, avatar_url), ' +
        'via_contact:contacts!showcase_events_via_contact_id_fkey(id, name, phone), ' +
        'property:properties(id, title), share:showcase_share_links(id, created_at, label)'
    );
  if (cursor) query = query.or(pulseFeedCursorFilter(cursor));
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (error) throw error;

  type Row = Omit<
    PulseEvent,
    'contact' | 'via_contact' | 'property' | 'share'
  > & {
    contact: PulseEvent['contact'] | PulseEvent['contact'][] | null;
    via_contact: PulseEvent['via_contact'] | PulseEvent['via_contact'][] | null;
    property: PulseEvent['property'] | PulseEvent['property'][] | null;
    share: PulseEvent['share'] | PulseEvent['share'][] | null;
  };

  return ((data ?? []) as unknown as Row[]).map((row) => ({
    ...row,
    contact: one(row.contact),
    via_contact: one(row.via_contact),
    property: one(row.property),
    share: one(row.share),
  }));
}

export async function fetchPropertyViewers(
  accountId: string,
  propertyId: string
): Promise<PulseViewer[]> {
  return withAnalyticsTimeout(
    fetchPropertyViewersUnbounded(accountId, propertyId),
    'Showcase Pulse viewers'
  );
}

async function fetchPropertyViewersUnbounded(
  accountId: string,
  propertyId: string
): Promise<PulseViewer[]> {
  const { data, error } = await supabase.rpc('pulse_property_viewers', {
    p_account_id: accountId,
    p_property_id: propertyId,
  });
  if (error) throw error;
  return (
    (data ?? []) as {
      contact_id: string;
      name: string | null;
      phone: string | null;
      views_count: number;
      sessions_count: number;
      last_at: string;
    }[]
  ).map((r) => ({
    contactId: r.contact_id,
    name: r.name,
    phone: r.phone,
    views: r.views_count,
    sessions: r.sessions_count,
    lastAt: r.last_at,
  }));
}
