import type { SupabaseClient } from '@supabase/supabase-js';

export const CONVERSATION_SUBJECT_WINDOW_MS = 2 * 60 * 60 * 1000;

interface ShareRow {
  property_id: string;
  created_at: string | null;
  last_shared_at: string | null;
}

interface RequestRow {
  property_id: string;
  created_at: string | null;
}

interface SubjectEvent {
  at: number;
  propertyIds: Set<string>;
}

function timeOf(value: string | null | undefined): number {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : 0;
}

export function pickConversationSubject(
  shares: ShareRow[],
  requests: RequestRow[],
  since: number
): string | null {
  const events = new Map<number, SubjectEvent>();
  const add = (at: number, propertyId: string) => {
    if (at < since) return;
    const event = events.get(at) ?? { at, propertyIds: new Set<string>() };
    event.propertyIds.add(propertyId);
    events.set(at, event);
  };
  for (const share of shares) {
    add(
      Math.max(timeOf(share.last_shared_at), timeOf(share.created_at)),
      share.property_id
    );
  }
  for (const request of requests) {
    add(timeOf(request.created_at), request.property_id);
  }
  const newest = [...events.values()].sort((a, b) => b.at - a.at)[0];
  if (!newest || newest.propertyIds.size !== 1) return null;
  return [...newest.propertyIds][0];
}

export async function recentConversationSubjectId(
  admin: SupabaseClient,
  accountId: string,
  contactId: string,
  now: number = Date.now()
): Promise<string | null> {
  const since = now - CONVERSATION_SUBJECT_WINDOW_MS;
  const sinceIso = new Date(since).toISOString();
  try {
    const [shares, requests] = await Promise.all([
      admin
        .from('property_shares')
        .select('property_id, created_at, last_shared_at')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .or(`created_at.gte.${sinceIso},last_shared_at.gte.${sinceIso}`)
        .limit(50),
      admin
        .from('property_location_requests')
        .select('property_id, created_at')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(5),
    ]);
    if (shares.error || requests.error) return null;
    return pickConversationSubject(
      (shares.data ?? []) as ShareRow[],
      (requests.data ?? []) as RequestRow[],
      since
    );
  } catch {
    return null;
  }
}
