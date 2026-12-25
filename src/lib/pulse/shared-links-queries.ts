import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PULSE_SHARED_LINKS_PAGE_SIZE,
  type PulseSharedLinkCursor,
  type PulseSharedLinkRow,
} from './shared-links';

export async function loadPulseSharedLinks(
  db: SupabaseClient,
  accountId: string,
  cursor: PulseSharedLinkCursor | null = null
): Promise<PulseSharedLinkRow[]> {
  const { data, error } = await db.rpc('pulse_shared_links', {
    p_account_id: accountId,
    p_before: cursor?.before ?? null,
    p_before_id: cursor?.beforeId ?? null,
    p_limit: PULSE_SHARED_LINKS_PAGE_SIZE,
  });
  if (error) throw error;
  return (data ?? []) as PulseSharedLinkRow[];
}
