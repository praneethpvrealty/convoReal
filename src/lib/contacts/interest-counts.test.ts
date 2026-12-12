import { describe, expect, it } from 'vitest';

import {
  INTEREST_CONTACT_CAP,
  interestContactsLabel,
  interestCountText,
  interestOptionCount,
  toInterestCounts,
} from './interest-counts';

describe('[CTM-013] counts inside the Enquired for picker', () => {
  const counts = toInterestCounts([
    { kind: 'property', value: 'p1', contacts: 12 },
    { kind: 'project', value: 'Meridian Park', contacts: 1 },
    { kind: 'other', value: 'x', contacts: 9 },
  ]);

  it('keys the aggregate rows by kind and value and ignores an unknown kind', () => {
    expect(counts).toEqual({
      property: { p1: 12 },
      project: { 'Meridian Park': 1 },
    });
  });

  it('reads an option the aggregate returned no row for as zero', () => {
    expect(interestOptionCount(counts, 'property', 'p1')).toBe(12);
    expect(interestOptionCount(counts, 'property', 'p2')).toBe(0);
    expect(interestOptionCount(counts, 'project', 'p1')).toBe(0);
  });

  it('shows no number while the counts are unknown', () => {
    expect(interestOptionCount(undefined, 'property', 'p1')).toBeUndefined();
    expect(interestOptionCount(null, 'project', 'x')).toBeUndefined();
  });

  it('caps the text at the most contacts the filtered list can hold', () => {
    expect(interestCountText(INTEREST_CONTACT_CAP)).toBe('150');
    expect(interestCountText(INTEREST_CONTACT_CAP + 1)).toBe('150+');
    expect(interestContactsLabel(1)).toBe('1 contact');
    expect(interestContactsLabel(0)).toBe('0 contacts');
    expect(interestContactsLabel(400)).toBe('150+ contacts');
  });
});
