import type { Property } from '@/types';

export const EARNS_RENT_FIELD = 'earns_rent';

export function propertyEarnsRent(
  property: Pick<
    Partial<Property>,
    'rental_income' | 'roi' | 'floor_tenancies' | 'earns_rent'
  >
): boolean {
  if (property.earns_rent === true) return true;
  if (Number(property.rental_income ?? 0) > 0) return true;
  if (Number(property.roi ?? 0) > 0) return true;
  if (!Array.isArray(property.floor_tenancies)) return false;
  return property.floor_tenancies.some(
    (floor) =>
      (typeof floor?.monthly_rent === 'number' && floor.monthly_rent > 0) ||
      Boolean(floor?.tenant_name?.trim())
  );
}
