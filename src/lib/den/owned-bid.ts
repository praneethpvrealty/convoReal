import type { SupabaseClient } from '@supabase/supabase-js';

import { UserFacingError } from '@/lib/auth/account';
import type { DenContext } from '@/lib/den/auth';
import type { BidRow } from '@/lib/den/bids';
import { loadOwnedProperty } from '@/lib/den/properties';

export async function loadOwnedBid(
  ctx: DenContext,
  db: SupabaseClient,
  bidId: string
): Promise<BidRow> {
  const { data, error } = await db
    .from('property_bids')
    .select('*')
    .eq('id', bidId)
    .maybeSingle();
  if (error) throw error;
  if (!data || !(await loadOwnedProperty(ctx, data.property_id as string))) {
    throw new UserFacingError('Offer not found', 404);
  }
  return data as BidRow;
}
