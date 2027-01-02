import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PULSE_ENQUIRY_PAGE_SIZE,
  tallyGateFunnel,
  type GateFunnel,
  type GateFunnelRow,
  type GateSurface,
  pulseEnquiryArchiveBefore,
  pulseEnquiryCountsSince,
  tallyPulseEnquiryCounts,
  type PulseEnquiryCursor,
  type PulseEnquiryKind,
  type PulseEnquiryRow,
} from './enquiries';
import {
  PULSE_SHORTLIST_SELECT,
  loadPulseShortlistEvents,
  pulseShortlistItems,
  type PulseShortlistEvent,
  type PulseShortlistItem,
  type PulseShortlistTarget,
} from './shortlists';

export async function loadPulseEnquiries(
  db: SupabaseClient,
  accountId: string,
  cursor: PulseEnquiryCursor | null = null,
  kind: PulseEnquiryKind | null = null,
  archived = false
): Promise<PulseEnquiryRow[]> {
  const { data, error } = await db.rpc('pulse_enquiry_feed', {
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
  db: SupabaseClient,
  accountId: string,
  row: Pick<PulseEnquiryRow, 'kind' | 'id'>,
  archived: boolean
): Promise<void> {
  const { error } = await db.rpc('set_pulse_enquiry_archived', {
    p_account_id: accountId,
    p_kind: row.kind,
    p_id: row.id,
    p_archived: archived,
  });
  if (error) throw error;
}

export async function archiveOldPulseEnquiries(
  db: SupabaseClient,
  accountId: string,
  kind: PulseEnquiryKind | null = null
): Promise<number> {
  const { data, error } = await db.rpc('archive_old_pulse_enquiries', {
    p_account_id: accountId,
    p_before: pulseEnquiryArchiveBefore(),
    p_kind: kind,
  });
  if (error) throw error;
  return Number(data) || 0;
}

export async function loadPulseEnquiryCounts(
  db: SupabaseClient,
  accountId: string
): Promise<Record<PulseEnquiryKind, number>> {
  const { data, error } = await db.rpc('pulse_enquiry_counts', {
    p_account_id: accountId,
    p_since: pulseEnquiryCountsSince(),
  });
  if (error) throw error;
  return tallyPulseEnquiryCounts(
    (data ?? []) as Array<{ kind: string; total: number | string }>
  );
}

export async function loadGateFunnel(
  db: SupabaseClient,
  accountId: string
): Promise<Record<GateSurface, GateFunnel>> {
  const { data, error } = await db.rpc('pulse_gate_funnel', {
    p_account_id: accountId,
    p_since: pulseEnquiryCountsSince(),
  });
  if (error) throw error;
  return tallyGateFunnel((data ?? []) as GateFunnelRow[]);
}

export async function loadPulseShortlist(
  db: SupabaseClient,
  accountId: string,
  target: PulseShortlistTarget
): Promise<PulseShortlistItem[]> {
  let visitor = { column: 'contact_id', value: target.contactId };
  if (!visitor.value) {
    const { data, error } = await db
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
    const { data, error } = await db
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
