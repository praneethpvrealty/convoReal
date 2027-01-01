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

  it('[CPL-060] leaves a locality, a bare direction and an excluded part alone', () => {
    for (const text of [
      'Whitefield',
      'east facing plots',
      'North Road villa',
      'anything except north bangalore',
    ]) {
      expect(splitBengaluruZones(text)).toEqual({
        zones: [],
        said: [],
        rest: text,
      });
    }
    expect(extractBengaluruZones('not east bangalore')).toEqual([]);
  });

  it('[CPL-060] counts the north-east and north-west under the north', () => {
    const north = bengaluruZoneLocalities('North Bengaluru');
    expect(north).toEqual(
      expect.arrayContaining(['Hebbal', 'Yelahanka', 'Hennur', 'Peenya'])
    );
    expect(north).not.toContain('Whitefield');
  });
});
