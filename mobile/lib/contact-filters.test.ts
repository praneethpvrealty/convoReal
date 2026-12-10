import { describe, it, expect } from 'vitest';

import {
  activeFilterCount,
  isNarrowed,
  narrowedSegmentCounts,
  segmentChipCount,
  type SegmentTallyRow,
  EMPTY_FILTERS,
  filtersKey,
  isDirty,
  sortColumn,
  type ContactFilters,
} from './contact-filters';

const withFilters = (patch: Partial<ContactFilters>): ContactFilters => ({
  ...EMPTY_FILTERS,
  ...patch,
});

describe('activeFilterCount', () => {
  it('is zero for the defaults', () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
  });

  it('counts each narrowing filter', () => {
    expect(
      activeFilterCount(
        withFilters({ classification: 'Buyer', areas: ['hsrlyt'] })
      )
    ).toBe(2);
    expect(
      activeFilterCount(
        withFilters({ minBudget: 5000000, maxBudget: 10000000 })
      )
    ).toBe(2);
  });

  it('[CTM-007] counts any number of selected areas as one filter', () => {
    expect(activeFilterCount(withFilters({ areas: ['brkfld'] }))).toBe(1);
    expect(
      activeFilterCount(withFilters({ areas: ['brkfld', 'acslyt'] }))
    ).toBe(1);
  });

  it('ignores sort, which orders rather than narrows', () => {
    expect(activeFilterCount(withFilters({ sort: 'name_asc' }))).toBe(0);
  });

  it('counts a zero budget bound rather than treating it as unset', () => {
    expect(activeFilterCount(withFilters({ minBudget: 0 }))).toBe(1);
  });
});

describe('isDirty', () => {
  it('is false only at the defaults', () => {
    expect(isDirty(EMPTY_FILTERS)).toBe(false);
  });

  it('is true for a filter or a non-default sort', () => {
    expect(isDirty(withFilters({ tagId: 'abc' }))).toBe(true);
    expect(isDirty(withFilters({ sort: 'max_budget_desc' }))).toBe(true);
  });
});

describe('sortColumn', () => {
  it('maps each key to its column and direction', () => {
    expect(sortColumn('created_desc')).toEqual({
      column: 'created_at',
      ascending: false,
    });
    expect(sortColumn('updated_desc')).toEqual({
      column: 'updated_at',
      ascending: false,
    });
    expect(sortColumn('name_asc')).toEqual({ column: 'name', ascending: true });
    expect(sortColumn('name_desc')).toEqual({
      column: 'name',
      ascending: false,
    });
    expect(sortColumn('last_contacted_desc')).toEqual({
      column: 'last_contacted_at',
      ascending: false,
    });
    expect(sortColumn('max_budget_desc')).toEqual({
      column: 'max_budget',
      ascending: false,
    });
    expect(sortColumn('max_budget_asc')).toEqual({
      column: 'max_budget',
      ascending: true,
    });
  });
});

describe('filtersKey', () => {
  it('separates filter sets that differ in one field', () => {
    expect(filtersKey(withFilters({ classification: 'Buyer' }))).not.toBe(
      filtersKey(withFilters({ classification: 'Seller' }))
    );
    expect(filtersKey(withFilters({ sort: 'name_asc' }))).not.toBe(
      filtersKey(EMPTY_FILTERS)
    );
  });

  it('is stable for equal filter sets', () => {
    expect(filtersKey(withFilters({ areas: ['wtfld'] }))).toBe(
      filtersKey(withFilters({ areas: ['wtfld'] }))
    );
  });

  it('does not confuse an unset bound with a zero one', () => {
    expect(filtersKey(withFilters({ minBudget: 0 }))).not.toBe(
      filtersKey(EMPTY_FILTERS)
    );
  });
});

describe('[CTM-013] segment pill counts under a narrowed list', () => {
  it('treats a search, an interest filter or an attribute filter as narrowing', () => {
    const none = { search: '  ', interest: false, filterCount: 0 };
    expect(isNarrowed(none)).toBe(false);
    expect(isNarrowed({ ...none, search: 'asha' })).toBe(true);
    expect(isNarrowed({ ...none, interest: true })).toBe(true);
    expect(isNarrowed({ ...none, filterCount: 1 })).toBe(true);
  });

  it('shows the account-wide count when nothing narrows', () => {
    expect(
      segmentChipCount({ narrowed: false, accountCount: 8, resultCount: 2 })
    ).toBe(8);
  });

  it('shows the narrowed count, zero included, when narrowed', () => {
    const narrowed = { narrowed: true, accountCount: 864 };
    expect(segmentChipCount({ ...narrowed, resultCount: 5 })).toBe(5);
    expect(segmentChipCount({ ...narrowed, resultCount: 0 })).toBe(0);
  });

  it('shows no number while the narrowed count is unknown', () => {
    expect(
      segmentChipCount({ narrowed: true, accountCount: 864, resultCount: null })
    ).toBeUndefined();
  });

  it('tallies a narrowed list into every segment by the list rules', () => {
    const row = (id: string, over: Partial<SegmentTallyRow> = {}) => ({
      id,
      status: 'active',
      is_archived: false,
      is_favorite: false,
      lead_temp: null,
      last_inquired_property_id: null,
      ...over,
    });
    expect(
      narrowedSegmentCounts(
        [
          row('plain'),
          row('hot', { lead_temp: 'HOT' }),
          row('enquired', { last_inquired_property_id: 'p-1' }),
          row('won', { is_favorite: true }),
          row('review', { status: 'pending_review', is_favorite: true }),
          row('review-hot', { status: 'pending_review', lead_temp: 'HOT' }),
          row('gone', { is_archived: true, is_favorite: true }),
        ],
        new Set(['won', 'review', 'gone'])
      )
    ).toEqual({
      active: 4,
      pending_review: 2,
      favorites: 2,
      transacted: 1,
      market_active: 2,
      archived: 1,
    });
  });
});
