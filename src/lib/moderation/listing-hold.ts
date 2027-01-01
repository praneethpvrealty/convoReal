import type { SupabaseClient } from '@supabase/supabase-js';

export const HIDDEN_LISTING_SEND_MESSAGE =
  'ConvoReal has hidden this listing after a report, so it cannot be sent. Contact support to ask for a review.';
export const LISTING_HIDDEN_CODE = 'LISTING_HIDDEN';

export class ListingHiddenError extends Error {
  readonly status = 409;
  readonly code = LISTING_HIDDEN_CODE;
  constructor() {
    super(HIDDEN_LISTING_SEND_MESSAGE);
    this.name = 'ListingHiddenError';
  }
}

const WITHHELD = {
  title: '',
  property_code: null,
  status: 'Archived',
  is_published: false,
  bedrooms: null,
  location: null,
  sublocality: null,
  city: null,
  images: [],
  video_url: null,
};

export function isListingHidden(listing: object | null | undefined): boolean {
  return Boolean(
    (listing as { moderation_hold_at?: string | null } | null | undefined)
      ?.moderation_hold_at
  );
}

export function withheldListing<T extends object>(listing: T): T {
  return { ...listing, ...WITHHELD };
}

/** The listing as a buyer may hear of it: one ConvoReal staff have
 *  hidden reads as not actively listed, with nothing that names it. */
export function listingForBuyer<T extends object>(listing: T): T {
  return isListingHidden(listing) ? withheldListing(listing) : listing;
}

export type ListingSendCheck = 'ok' | 'hidden' | 'gone' | 'unread';

export const LISTING_SEND_REFUSALS: Record<
  Exclude<ListingSendCheck, 'ok'>,
  string
> = {
  hidden: HIDDEN_LISTING_SEND_MESSAGE,
  gone: 'This listing has been deleted, so it was not sent.',
  unread: 'This listing could not be checked, so it was not sent. Try again.',
};

export async function checkListingBeforeSend(
  db: SupabaseClient,
  accountId: string,
  propertyId: string
): Promise<ListingSendCheck> {
  const { data, error } = await db
    .from('properties')
    .select('moderation_hold_at')
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) {
    console.error('[listing-hold] hold check failed:', error.message);
    return 'unread';
  }
  if (!data) return 'gone';
  return isListingHidden(data) ? 'hidden' : 'ok';
}

/** Which of these listings may still be sent. A failed read allows none. */
export async function sendableListingIds(
  db: SupabaseClient,
  accountId: string,
  propertyIds: string[]
): Promise<Set<string>> {
  if (propertyIds.length === 0) return new Set();
  const { data, error } = await db
    .from('properties')
    .select('id, moderation_hold_at')
    .eq('account_id', accountId)
    .in('id', propertyIds);
  if (error) {
    console.error('[listing-hold] hold check failed:', error.message);
    return new Set();
  }
  return new Set(
    ((data ?? []) as { id: string }[])
      .filter((row) => !isListingHidden(row))
      .map((row) => row.id)
  );
}
