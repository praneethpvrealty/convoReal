import { describe, it, expect } from 'vitest';

import {
  interestChipLabel,
  interestSelectionLabel,
  isInterestChosen,
  toInterestSelection,
  toggleInterestFilter,
  interestListingSearchFilter,
  interestListingSubtitle,
  projectOptions,
  withoutInterestedProperty,
  withoutLastInquiredProperty,
  type InterestFilter,
} from './contact-interest';

describe('[CTM-003] interest removal cache reconciliation', () => {
  it('removes the stale property and clears only the matching headline pointer', () => {
    expect(
      withoutInterestedProperty([{ id: 'p-1' }, { id: 'p-2' }], 'p-1')
    ).toEqual([{ id: 'p-2' }]);
    expect(
      withoutLastInquiredProperty(
        { id: 'c-1', last_inquired_property_id: 'p-1' },
        'p-1'
      )
    ).toEqual({ id: 'c-1', last_inquired_property_id: null });
    expect(
      withoutLastInquiredProperty(
        { id: 'c-1', last_inquired_property_id: 'p-2' },
        'p-1'
      )
    ).toEqual({ id: 'c-1', last_inquired_property_id: 'p-2' });
  });
});

describe('interestChipLabel', () => {
  it('passes short labels through untouched', () => {
    expect(
      interestChipLabel({ kind: 'property', value: 'x', label: 'HSR-101' })
    ).toBe('HSR-101');
  });

  it('ellipsises a long project name', () => {
    expect(
      interestChipLabel({
        kind: 'project',
        value: 'p',
        label: 'Prestige Lakeside Habitat',
      })
    ).toBe('Prestige Lakeside…');
  });

  it('does not leave a dangling space before the ellipsis', () => {
    expect(
      interestChipLabel(
        { kind: 'project', value: 'p', label: 'Sobha Dream Acres' },
        7
      )
    ).toBe('Sobha…');
  });
});

describe('projectOptions', () => {
  const rows = [
    { project: 'Prestige Lakeside' },
    { project: 'prestige lakeside' },
    { project: '  Prestige Lakeside  ' },
    { project: 'Sobha Dream Acres' },
    { project: null },
    { project: '   ' },
    {},
  ];

  it('dedupes case-insensitively and counts units', () => {
    expect(projectOptions(rows)).toEqual([
      { name: 'Prestige Lakeside', count: 3 },
      { name: 'Sobha Dream Acres', count: 1 },
    ]);
  });

  it('drops blank and missing project names', () => {
    expect(projectOptions([{ project: null }, { project: ' ' }, {}])).toEqual(
      []
    );
  });

  it('filters by a case-insensitive substring', () => {
    expect(projectOptions(rows, 'sobha')).toEqual([
      { name: 'Sobha Dream Acres', count: 1 },
    ]);
    expect(projectOptions(rows, 'lake')).toEqual([
      { name: 'Prestige Lakeside', count: 3 },
    ]);
    expect(projectOptions(rows, 'nothing')).toEqual([]);
  });

  it('orders by unit count, then name', () => {
    expect(
      projectOptions([
        { project: 'Zenith' },
        { project: 'Aspen' },
        { project: 'Brigade' },
        { project: 'Brigade' },
      ])
    ).toEqual([
      { name: 'Brigade', count: 2 },
      { name: 'Aspen', count: 1 },
      { name: 'Zenith', count: 1 },
    ]);
  });
});

describe('interestListingSearchFilter', () => {
  it('searches the address columns, so a tower named only in the location is found', () => {
    const filter = interestListingSearchFilter('Merid');
    expect(filter).toContain('location.ilike."%Merid%"');
    expect(filter).toContain('sublocality.ilike."%Merid%"');
    expect(filter).toContain('city.ilike."%Merid%"');
    expect(filter).toContain('property_code.ilike."%Merid%"');
    expect(filter).toContain('title.ilike."%Merid%"');
    expect(filter).toContain('project.ilike."%Merid%"');
  });

  it('keeps address punctuation, quoted so a comma cannot split the filter', () => {
    const filter = interestListingSearchFilter('Meridian Park, (Tower 3)');
    expect(filter).toContain('location.ilike."%Meridian Park, (Tower 3)%"');
    expect(filter?.split('",')).toHaveLength(6);
  });

  it('escapes a quote or backslash so it cannot end the value early', () => {
    expect(interestListingSearchFilter('a"b\\c')).toContain(
      'title.ilike."%a\\"b\\\\c%"'
    );
  });

  it('returns null when nothing searchable is left', () => {
    expect(interestListingSearchFilter(' %* ')).toBeNull();
  });
});

describe('interestListingSubtitle', () => {
  it('shows the address a search may have matched on', () => {
    expect(
      interestListingSubtitle({
        property_code: 'PROP-2607',
        title: '3 BHK Flat in Prestige Smart City',
        project: null,
        location: 'Meridian Park, Tower 3',
        sublocality: null,
      })
    ).toBe('3 BHK Flat in Prestige Smart City · Meridian Park, Tower 3');
  });

  it('is undefined for a listing with only a title headline', () => {
    expect(interestListingSubtitle({ title: 'Corner plot' })).toBeUndefined();
  });
});

describe('[CTM-013] Enquired for multi-select', () => {
  const plot = { kind: 'property' as const, value: 'p1', label: 'PROP-1226' };
  const city = {
    kind: 'project' as const,
    value: 'Surya City',
    label: 'Surya City',
  };

  it('toggles each choice on and off and splits them by kind', () => {
    const both = toggleInterestFilter(toggleInterestFilter([], plot), city);
    expect(isInterestChosen(both, plot)).toBe(true);
    expect(toInterestSelection(both)).toEqual({
      propertyIds: ['p1'],
      projects: ['Surya City'],
    });
    expect(toggleInterestFilter(both, plot)).toEqual([city]);
  });

  it('labels one choice by itself and several by the first and a count', () => {
    expect(interestSelectionLabel([])).toBe('');
    expect(interestSelectionLabel([plot])).toBe('PROP-1226');
    expect(interestSelectionLabel([plot, city])).toBe('PROP-1226 +1');
  });

  it('stops adding at the shared cap', () => {
    let chosen: InterestFilter[] = [];
    for (let i = 0; i < 20; i += 1) {
      chosen = toggleInterestFilter(chosen, { ...plot, value: `p${i}` });
    }
    expect(toggleInterestFilter(chosen, { ...plot, value: 'extra' })).toBe(
      chosen
    );
  });
});
