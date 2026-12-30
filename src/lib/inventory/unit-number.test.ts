import { describe, expect, it } from 'vitest';

import { splitUnitNumber, unitNumberFilter } from './unit-number';

describe('site and unit numbers in a search', () => {
  it.each([
    ['site number 27 HBR Layout', '27', 'HBR Layout', true],
    ['Site No. 27, HBR Layout', '27', ', HBR Layout', true],
    ['#253 Whitefield', '253', 'Whitefield', true],
    ['HBR Layout site no 27/2', '27/2', 'HBR Layout', true],
    ['flat 4B Palm Grove', '4b', 'Palm Grove', false],
  ])('[CPL-053] reads %s', (text, unit, rest, marked) => {
    expect(splitUnitNumber(text)).toEqual({ unit, rest, marked });
  });

  it.each([
    '3 BHK in Whitefield',
    'plot 30x40 HBR Layout',
    'plot 1200 sqft',
    'villa 2 cr',
    'HBR Layout phase 5',
    '5th Phase HBR Layout',
    'road no 12 Jubilee Hills',
    'Meridian Park',
    undefined,
  ])('[CPL-053] does not take a number from %s', (text) => {
    expect(splitUnitNumber(text)).toBeNull();
  });

  it('[CPL-053] looks in the unit, title and address', () => {
    const filter = unitNumberFilter('27"),x');
    for (const column of ['unit_no', 'title', 'location']) {
      expect(filter).toContain(`${column}.imatch."`);
    }
    expect(filter).toContain('27x(');
    expect(filter.match(/"/g)).toHaveLength(6);
  });
});
