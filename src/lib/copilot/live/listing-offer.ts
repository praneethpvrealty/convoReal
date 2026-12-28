import type { SupabaseClient } from '@supabase/supabase-js';
import { shareableListings } from '@/lib/inventory/tracked-listing-links';
import { propertyShowcaseUrl } from '@/lib/share-message-builder';
import { accountShowcaseBase } from '@/lib/showcase/account-showcase-url';
import { listingShareText } from './listing-share-text';

/** A listing's facts and page, in the words its own share message uses. */
export interface LiveListingOffer {
  facts: string;
  url: string;
}

/** Null when the listing has no public page these people may open. */
export async function findLiveListingOffer(
  ctx: { supabase: SupabaseClient; accountId: string },
  listingId: string,
  toAgents: boolean
): Promise<LiveListingOffer | null> {
  const { listed } = await shareableListings(
    ctx,
    [listingId],
    toAgents ? { classification: 'Agent' } : null
  );
  const listing = listed[0];
  if (!listing) return null;
  const [settings, base] = await Promise.all([
    ctx.supabase
      .from('showcase_settings')
      .select('currency')
      .eq('account_id', ctx.accountId)
      .maybeSingle(),
    accountShowcaseBase(ctx.supabase, ctx.accountId),
  ]);
  if (settings.error) throw new Error(settings.error.message);
  return {
    facts: listingShareText(listing, settings.data?.currency || 'INR').facts,
    url: propertyShowcaseUrl(base, listing),
  };
}
