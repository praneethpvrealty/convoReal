import type { Property } from '@/types';
import { filterPropertiesBySearch } from '@/lib/inventory/search-filter';

export const SPECIALITY_CARD_LIMIT = 6;

export interface ShowcaseSpeciality {
  label: string;
  count: number;
}

export function showcaseSpecialities(
  properties: Property[],
  labels: string[] | null | undefined
): ShowcaseSpeciality[] {
  const seen = new Set<string>();
  const specialities: ShowcaseSpeciality[] = [];
  for (const raw of labels ?? []) {
    const label = raw.trim();
    const key = label.toLocaleLowerCase('en-IN');
    if (!label || seen.has(key)) continue;
    seen.add(key);
    const count = filterPropertiesBySearch(properties, label).length;
    if (count > 0) specialities.push({ label, count });
  }
  return specialities.slice(0, SPECIALITY_CARD_LIMIT);
}
