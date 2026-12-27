import { describe, expect, it } from 'vitest';

import {
  EMPTY_INTEREST_SELECTION,
  INTEREST_SELECTION_CAP,
  interestListArgs,
  interestSelectionSize,
  labelsMatchedListing,
  toggleInterest,
} from './interest-selection';

describe('[CTM-013] Enquired for multi-select', () => {
  it('adds an option that is not chosen and removes one that is', () => {
    const one = toggleInterest(EMPTY_INTEREST_SELECTION, 'property', 'p1');
    const two = toggleInterest(one, 'project', 'Surya City');
    expect(two).toEqual({ propertyIds: ['p1'], projects: ['Surya City'] });
    expect(interestSelectionSize(two)).toBe(2);
    expect(toggleInterest(two, 'property', 'p1')).toEqual({
      propertyIds: [],
      projects: ['Surya City'],
    });
  });

  it('stops adding at the cap but still removes', () => {
    let selection = EMPTY_INTEREST_SELECTION;
    for (let i = 0; i < INTEREST_SELECTION_CAP; i += 1) {
      selection = toggleInterest(selection, 'property', `p${i}`);
    }
    expect(toggleInterest(selection, 'project', 'Surya City')).toBe(selection);
    expect(
      interestSelectionSize(toggleInterest(selection, 'property', 'p0'))
    ).toBe(INTEREST_SELECTION_CAP - 1);
  });

  it('labels the matched listing unless one listing alone is chosen', () => {
    expect(labelsMatchedListing({ propertyIds: ['p1'], projects: [] })).toBe(
      false
    );
    expect(
      labelsMatchedListing({ propertyIds: ['p1', 'p2'], projects: [] })
    ).toBe(true);
    expect(labelsMatchedListing({ propertyIds: [], projects: ['A'] })).toBe(
      true
    );
  });

  it('sends at most the cap of each kind to SQL', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const args = interestListArgs({ propertyIds: ids, projects: ['A'] });
    expect(args.p_property_ids).toHaveLength(INTEREST_SELECTION_CAP);
    expect(args.p_projects).toEqual(['A']);
  });
});
