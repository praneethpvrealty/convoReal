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

/** The listing as a buyer may hear of it: one ConvoReal staff have
 *  hidden reads as not actively listed, with nothing that names it. */
export function listingForBuyer<T extends object>(listing: T): T {
  return isListingHidden(listing) ? { ...listing, ...WITHHELD } : listing;
}
