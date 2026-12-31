import { describe, expect, it } from 'vitest';

import {
  PEOPLE_STACK_FACES,
  STACK_REVEAL_MAX_MS,
  peopleStack,
  personInitials,
  stackRevealDelay,
  stackSplit,
} from './people-stack';

const people = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    name: `Buyer ${i}`,
  }));

describe('[MOT-005] a stack of people opens into the full list', () => {
  it('takes the first and last word of a name for the initials', () => {
    expect(personInitials('Asha Rao')).toBe('AR');
    expect(personInitials('  ravi  kumar  varma ')).toBe('RV');
    expect(personInitials('Meera')).toBe('M');
    expect(personInitials('émile zola')).toBe('ÉZ');
  });

  it('never shows digits as initials', () => {
    expect(personInitials('+91 98765 43210')).toBe('#');
    expect(personInitials('2BHK Buyer')).toBe('BB');
    expect(personInitials('')).toBe('?');
    expect(personInitials(null)).toBe('?');
    expect(personInitials(undefined)).toBe('?');
  });

  it('draws a few faces and counts the rest', () => {
    const stack = peopleStack(people(9));
    expect(stack.faces.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(stack.faces).toHaveLength(PEOPLE_STACK_FACES);
    expect(stack.extra).toBe(5);
    expect(peopleStack(people(2))).toEqual({ faces: people(2), extra: 0 });
    expect(peopleStack(people(3), 0)).toEqual({ faces: [], extra: 3 });
  });

  it('stacks only what does not fit the preview, and nothing once open', () => {
    const closed = stackSplit(people(8), 6, false);
    expect(closed.visible.map((p) => p.id)).toEqual([
      'p0',
      'p1',
      'p2',
      'p3',
      'p4',
      'p5',
    ]);
    expect(closed.stacked.map((p) => p.id)).toEqual(['p6', 'p7']);

    const open = stackSplit(people(8), 6, true);
    expect(open.visible).toHaveLength(8);
    expect(open.stacked).toEqual([]);

    const fits = stackSplit(people(6), 6, false);
    expect(fits.visible).toHaveLength(6);
    expect(fits.stacked).toEqual([]);
  });

  it('staggers revealed rows and caps the wait', () => {
    expect(stackRevealDelay(0)).toBe(0);
    expect(stackRevealDelay(1)).toBe(40);
    expect(stackRevealDelay(3)).toBe(120);
    expect(stackRevealDelay(50)).toBe(STACK_REVEAL_MAX_MS);
    expect(stackRevealDelay(-2)).toBe(0);
    expect(stackRevealDelay(Number.NaN)).toBe(0);
  });
});
