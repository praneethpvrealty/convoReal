import { describe, expect, it } from 'vitest';
import {
  bengaluruZoneLocalities,
  extractBengaluruZones,
  splitBengaluruZones,
} from './bengaluru-zones';

describe('Bengaluru zones in a search', () => {
  it('[CPL-060] takes the part of the city out of the words and keeps the rest', () => {
    expect(splitBengaluruZones('commercial in North Bangalore')).toEqual({
      zones: ['North Bengaluru'],
      said: ['north bangalore'],
      rest: 'commercial in',
    });
    expect(splitBengaluruZones('Office space on ORR under 2 crore')).toEqual({
      zones: ['ORR'],
      said: ['orr'],
      rest: 'Office space on under 2 crore',
    });
    expect(
      splitBengaluruZones('south-east bengaluru and east bangalore plots')
    ).toEqual({
      zones: ['South-East Bengaluru', 'East Bengaluru'],
      said: ['south-east bengaluru', 'east bangalore'],
      rest: 'and plots',
    });
  });

  it('[CPL-060] leaves a locality and a bare direction alone', () => {
    for (const text of [
      'Whitefield',
      'east facing plots',
      'North Road villa',
    ]) {
      expect(splitBengaluruZones(text)).toEqual({
        zones: [],
        said: [],
        rest: text,
      });
    }
  });

  it('[CPL-060] takes a ruled-out part out of the words with its negating word', () => {
    expect(
      splitBengaluruZones('buyers in East Bengaluru, not South Bangalore')
    ).toEqual({
      zones: ['East Bengaluru'],
      said: ['east bengaluru'],
      rest: 'buyers in ,',
    });
    expect(splitBengaluruZones('anything except north bangalore')).toEqual({
      zones: [],
      said: [],
      rest: 'anything',
    });
    expect(extractBengaluruZones('not east bangalore')).toEqual([]);
    expect(
      extractBengaluruZones('East Bengaluru, not South Bangalore')
    ).toEqual(['East Bengaluru']);
  });

  it('[CPL-060] counts the north-east and north-west under the north', () => {
    const north = bengaluruZoneLocalities('North Bengaluru');
    expect(north).toEqual(
      expect.arrayContaining(['Hebbal', 'Yelahanka', 'Hennur', 'Peenya'])
    );
    expect(north).not.toContain('Whitefield');
  });
});
