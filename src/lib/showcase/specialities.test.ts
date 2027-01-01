import { describe, expect, it } from 'vitest';
import type { Property } from '@/types';
import { filterPropertiesBySearch } from '@/lib/inventory/search-filter';
import { SPECIALITY_CARD_LIMIT, showcaseSpecialities } from './specialities';

const listing = (extra: Partial<Property>) =>
  ({
    id: extra.title,
    status: 'Available',
    listing_type: 'Sale',
    price: 10_000_000,
    city: 'Bengaluru',
    ...extra,
  }) as unknown as Property;

const catalogue = [
  listing({ title: 'KIADB industrial plot', type: 'Industrial Land' }),
  listing({ title: 'Farm land by the lake', type: 'Agricultural Land' }),
  listing({ title: 'Mango orchard', type: 'Agricultural Land' }),
  listing({ title: 'Corner villa', type: 'Villa' }),
];

describe('[PRP-106] showcase specialities', () => {
  it('counts each speciality with the search a visitor gets on tapping it', () => {
    const specialities = showcaseSpecialities(catalogue, [
      'KIADB lands',
      'Agricultural lands',
      'Residential villas',
    ]);
    expect(specialities).toEqual([
      { label: 'KIADB lands', count: 1 },
      { label: 'Agricultural lands', count: 2 },
      { label: 'Residential villas', count: 1 },
    ]);
    for (const speciality of specialities) {
      expect(
        filterPropertiesBySearch(catalogue, speciality.label)
      ).toHaveLength(speciality.count);
    }
  });

  it('leaves out a speciality no listing matches, and a repeated one', () => {
    expect(
      showcaseSpecialities(catalogue, [
        'Warehouses',
        ' Residential villas ',
        'residential villas',
        '',
      ])
    ).toEqual([{ label: 'Residential villas', count: 1 }]);
  });

  it('is empty when the workspace has listed none', () => {
    expect(showcaseSpecialities(catalogue, null)).toEqual([]);
    expect(showcaseSpecialities(catalogue, [])).toEqual([]);
  });

  it('keeps to the first few that match', () => {
    const labels = Array.from(
      { length: SPECIALITY_CARD_LIMIT + 3 },
      (_, index) => `Villas under ${index + 2} cr`
    );
    const specialities = showcaseSpecialities(catalogue, labels);
    expect(specialities).toHaveLength(SPECIALITY_CARD_LIMIT);
    expect(specialities[0].label).toBe('Villas under 2 cr');
  });
});
