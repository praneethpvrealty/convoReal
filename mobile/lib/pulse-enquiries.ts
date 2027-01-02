import type { Ionicons } from '@expo/vector-icons';
import { withAnalyticsTimeout } from '@/lib/analytics-request';
import { supabase } from '@/lib/supabase';
import {
  PULSE_ENQUIRY_PAGE_SIZE,
  pulseEnquiryArchiveBefore,
  pulseEnquiryCountsSince,
  tallyPulseEnquiryCounts,
  type PulseEnquiryCursor,
  type PulseEnquiryKind,
  type PulseEnquiryRow,
} from '@shared/lib/pulse/enquiries';
import {
  tallyGateFunnel,
  type GateFunnel,
  type GateFunnelRow,
  type GateSurface,
} from '@shared/lib/pulse/enquiries';
import {
  PULSE_SHORTLIST_SELECT,
  loadPulseShortlistEvents,
  pulseShortlistItems,
  type PulseShortlistEvent,
  type PulseShortlistItem,
  type PulseShortlistTarget,
} from '@shared/lib/pulse/shortlists';

export async function fetchGateFunnel(
  accountId: string
): Promise<Record<GateSurface, GateFunnel>> {
  return withAnalyticsTimeout(
    (async () => {
      const { data, error } = await supabase.rpc('pulse_gate_funnel', {
        p_account_id: accountId,
        p_since: pulseEnquiryCountsSince(),
      });
      if (error) throw error;
      return tallyGateFunnel((data ?? []) as GateFunnelRow[]);
    })(),
    'Showcase Pulse popup funnel'
  );
}

/**
 * Web parity: the Pulse "Enquiries & requests" view
 * (src/components/pulse/enquiries-panel.tsx). The rows, their wording
 * and the follow-up flag come from the shared module; this file only
 * fetches them and names the icon for each kind.
 */

export const ENQUIRY_KIND_ICONS: Record<
  PulseEnquiryKind,
  React.ComponentProps<typeof Ionicons>['name']
> = {
  gate_lead: 'person-add-outline',
  enquiry: 'mail-open-outline',
  location_request: 'location-outline',
  document_request: 'document-text-outline',
  rating: 'star-outline',
  shortlist: 'bookmark-outline',
  whatsapp_tap: 'logo-whatsapp',
  check_in: 'chatbubble-ellipses-outline',
};

export async function fetchPulseEnquiries(
  accountId: string,
  cursor: PulseEnquiryCursor | null = null,
  kind: PulseEnquiryKind | null = null,
  archived = false
): Promise<PulseEnquiryRow[]> {
  return withAnalyticsTimeout(
    fetchPulseEnquiriesUnbounded(accountId, cursor, kind, archived),
    'Showcase Pulse enquiries'
  );
}

async function fetchPulseEnquiriesUnbounded(
  accountId: string,
  cursor: PulseEnquiryCursor | null,
  kind: PulseEnquiryKind | null,
  archived: boolean
): Promise<PulseEnquiryRow[]> {
  const { data, error } = await supabase.rpc('pulse_enquiry_feed', {
    p_account_id: accountId,
    p_before: cursor?.before ?? null,
    p_before_id: cursor?.beforeId ?? null,
    p_limit: PULSE_ENQUIRY_PAGE_SIZE,
    p_kind: kind,
    p_archived: archived,
  });
  if (error) throw error;
  return (data ?? []) as PulseEnquiryRow[];
}

export async function setPulseEnquiryArchived(
  accountId: string,
  row: Pick<PulseEnquiryRow, 'kind' | 'id'>,
  archived: boolean
): Promise<void> {
  const { error } = await withAnalyticsTimeout(
    supabase.rpc('set_pulse_enquiry_archived', {
      p_account_id: accountId,
      p_kind: row.kind,
      p_id: row.id,
      p_archived: archived,
    }),
    'Showcase Pulse archive'
  );
  if (error) throw error;
}

export async function archiveOldPulseEnquiries(
  accountId: string,
  kind: PulseEnquiryKind | null = null
): Promise<number> {
  const { data, error } = await withAnalyticsTimeout(
    supabase.rpc('archive_old_pulse_enquiries', {
      p_account_id: accountId,
      p_before: pulseEnquiryArchiveBefore(),
      p_kind: kind,
    }),
    'Showcase Pulse bulk archive'
  );
  if (error) throw error;
  return Number(data) || 0;
}

export async function fetchPulseEnquiryCounts(
  accountId: string
): Promise<Record<PulseEnquiryKind, number>> {
  return withAnalyticsTimeout(
    fetchPulseEnquiryCountsUnbounded(accountId),
    'Showcase Pulse enquiry counts'
  );
}

async function fetchPulseEnquiryCountsUnbounded(
  accountId: string
): Promise<Record<PulseEnquiryKind, number>> {
  const { data, error } = await supabase.rpc('pulse_enquiry_counts', {
    p_account_id: accountId,
    p_since: pulseEnquiryCountsSince(),
  });
  if (error) throw error;
  return tallyPulseEnquiryCounts(
    (data ?? []) as Array<{ kind: string; total: number | string }>
  );
}

export async function fetchPulseShortlist(
  accountId: string,
  target: PulseShortlistTarget
): Promise<PulseShortlistItem[]> {
  return withAnalyticsTimeout(
    fetchPulseShortlistUnbounded(accountId, target),
    'Showcase Pulse shortlist'
  );
}

async function fetchPulseShortlistUnbounded(
  accountId: string,
  target: PulseShortlistTarget
): Promise<PulseShortlistItem[]> {
  let visitor = { column: 'contact_id', value: target.contactId };
  if (!visitor.value) {
    const { data, error } = await supabase
      .from('showcase_events')
      .select('session_key')
      .eq('account_id', accountId)
      .eq('id', target.eventId)
      .maybeSingle();
    if (error) throw error;
    visitor = { column: 'session_key', value: data?.session_key ?? null };
    if (!visitor.value) return [];
  }
  const { column, value } = visitor;
  const events = await loadPulseShortlistEvents(async (from, to) => {
    const { data, error } = await supabase
      .from('showcase_events')
      .select(PULSE_SHORTLIST_SELECT)
      .eq('account_id', accountId)
      .eq('event_type', 'shortlist')
      .eq(column, value)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as unknown as PulseShortlistEvent[];
  });
  return pulseShortlistItems(events);
}
