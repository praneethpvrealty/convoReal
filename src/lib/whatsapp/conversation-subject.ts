import type { SupabaseClient } from '@supabase/supabase-js';

export const CONVERSATION_SUBJECT_WINDOW_MS = 2 * 60 * 60 * 1000;
export const SHARE_BATCH_GAP_MS = 2 * 60 * 1000;

interface ShareRow {
  property_id: string;
  created_at: string | null;
  last_shared_at: string | null;
}

interface RequestRow {
  property_id: string;
  created_at: string | null;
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
  const shareEvents = shares
    .map((share) => ({
      at: Math.max(timeOf(share.last_shared_at), timeOf(share.created_at)),
      propertyId: share.property_id,
    }))
    .filter((event) => event.at >= since)
    .sort((a, b) => b.at - a.at);
  const batch = new Set<string>();
  let previous = shareEvents[0]?.at ?? 0;
  for (const event of shareEvents) {
    if (previous - event.at > SHARE_BATCH_GAP_MS) break;
    batch.add(event.propertyId);
    previous = event.at;
  }
  const latestShareAt = shareEvents[0]?.at ?? -Infinity;

  const latestRequest = requests
    .map((request) => ({
      at: timeOf(request.created_at),
      propertyId: request.property_id,
    }))
    .filter((event) => event.at >= since)
    .sort((a, b) => b.at - a.at)[0];

  if (latestRequest && latestRequest.at > latestShareAt) {
    return latestRequest.propertyId;
  }
  return batch.size === 1 ? [...batch][0] : null;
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
        .order('last_shared_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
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
