import type { Property } from '@/types';
import { formatCurrency } from '@/lib/format/currency';
import { isLocationGuarded } from '@/lib/inventory/location-guard';

export function formatShareAmount(
  amount: number | null | undefined,
  currency: string = 'INR'
): string {
  const n = Number(amount);
  if (!n || isNaN(n) || n <= 0) return '';
  return formatCurrency(n, currency);
}

export function priceLine(property: Property, currency: string): string {
  if (
    property.listing_type === 'Rent' ||
    property.listing_type === 'Built to Suit'
  ) {
    const rent = formatShareAmount(property.rent_per_month, currency);
    if (!rent) return 'Price on request';
    const maint = formatShareAmount(property.maintenance, currency);
    return maint ? `${rent}/mo + ${maint} maintenance` : `${rent}/mo`;
  }
  if (property.listing_type === 'JV/JD') {
    if (property.owner_share_percent && property.builder_share_percent) {
      return `JV — Owner ${property.owner_share_percent}% : Builder ${property.builder_share_percent}%`;
    }
    return 'JV/JD — terms on request';
  }
  return formatShareAmount(property.price, currency) || 'Price on request';
}

/** The locality; the address only when the listing's location is open. */
export function locationLine(property: Property): string {
  const locality = [property.sublocality, property.city, property.state]
    .filter(Boolean)
    .join(', ');
  if (locality) return locality;
  return isLocationGuarded(property) ? '' : property.location || '';
}
