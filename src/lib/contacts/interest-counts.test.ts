import { describe, expect, it } from 'vitest';

import {
  INTEREST_CONTACT_CAP,
  interestContactsLabel,
  interestCountRequest,
  interestCountText,
  interestOptionCount,
  toInterestCounts,
} from './interest-counts';

describe('[CTM-013] counts inside the Enquired for picker', () => {
  const counts = toInterestCounts(
    [
      { kind: 'property', value: 'p1', contacts: 12 },
      { kind: 'project', value: 'Meridian Park', contacts: 1 },
      { kind: 'other', value: 'x', contacts: 9 },
    ],
    interestCountRequest(['p1', 'p2'], ['Meridian Park', 'Blue Waters'])
  );

  it('keys the aggregate rows by kind and value and ignores an unknown kind', () => {
    expect(counts).toEqual({
      property: { p1: 12, p2: 0 },
      project: { 'Meridian Park': 1, 'Blue Waters': 0 },
    });
  });

  it('reads an asked option the aggregate returned no row for as zero', () => {
    expect(interestOptionCount(counts, 'property', 'p1')).toBe(12);
    expect(interestOptionCount(counts, 'property', 'p2')).toBe(0);
    expect(interestOptionCount(counts, 'project', 'Blue Waters')).toBe(0);
  });

  it('shows no number for an option past the bound the call asked about', () => {
    const names = Array.from({ length: 130 }, (_, i) => `Project ${i}`);
    const asked = interestCountRequest([], names);
    const bounded = toInterestCounts([], asked);
    expect(asked.projects).toHaveLength(100);
    expect(interestOptionCount(bounded, 'project', 'Project 99')).toBe(0);
    expect(
      interestOptionCount(bounded, 'project', 'Project 100')
    ).toBeUndefined();
    expect(
      interestOptionCount(bounded, 'property', 'toString')
    ).toBeUndefined();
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
