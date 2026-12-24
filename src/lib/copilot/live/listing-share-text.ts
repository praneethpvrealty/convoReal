import type { Property } from '@/types';
import { locationLine, priceLine } from '@/lib/inventory/listing-lines';
import {
  isTeaserGated,
  priceBand,
  teaserTitle,
} from '@/lib/inventory/showcase-visibility';

export const LISTING_SHARE_TEXT_COLUMNS =
  'title, property_code, status, type, listing_type, price, rent_per_month, maintenance, owner_share_percent, builder_share_percent, bedrooms, project, sublocality, city, state, location, location_privacy, showcase_visibility';

/**
 * One listing's title and facts line for a list sent to a buyer. A
 * teaser-gated listing is named only by its neutral headline and price
 * band, and a guarded location stays at its locality, as on its page. The
 * band is drawn in rupees, so another currency goes out without one.
 */
export function listingShareText(
  property: Property,
  currency: string
): { title: string; facts: string } {
  if (isTeaserGated(property)) {
    const band = currency === 'INR' ? priceBand(property.price) : null;
    return {
      title: teaserTitle(property),
      facts: ['Confidential listing', band ? `Guide price ${band}` : '']
        .filter(Boolean)
        .join(' · '),
    };
  }
  return {
    title: property.title?.trim() || property.property_code || 'Listing',
    facts: [
      property.property_code,
      property.status,
      priceLine(property, currency),
      property.project?.trim() || locationLine(property),
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
