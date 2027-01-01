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
      excluded: [],
      rest: 'commercial in',
    });
    expect(splitBengaluruZones('Office space on ORR under 2 crore')).toEqual({
      zones: ['ORR'],
      excluded: [],
      rest: 'Office space on under 2 crore',
    });
    expect(
      splitBengaluruZones('south-east bengaluru and east bangalore plots')
    ).toEqual({
      zones: ['South-East Bengaluru', 'East Bengaluru'],
      excluded: [],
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
        excluded: [],
        rest: text,
      });
    }
  });

  it('[CPL-060] takes a ruled-out part out of the words with its negating word', () => {
    expect(
      splitBengaluruZones('buyers in East Bengaluru, not South Bangalore')
    ).toEqual({
      zones: ['East Bengaluru'],
      excluded: ['South Bengaluru'],
      rest: 'buyers in ,',
    });
    expect(splitBengaluruZones('anything except north bangalore')).toEqual({
      zones: [],
      excluded: ['North Bengaluru'],
      rest: 'anything',
    });
    expect(extractBengaluruZones('not east bangalore')).toEqual([]);
    for (const ask of [
      'buyers not in South Bangalore',
      'flats except for the South Bengaluru',
      'anything other than south bangalore',
      'avoid anything near South Bangalore',
    ]) {
      expect(splitBengaluruZones(ask).zones).toEqual([]);
    }
    expect(splitBengaluruZones('buyers not in South Bangalore').rest).toBe(
      'buyers'
    );
    expect(
      splitBengaluruZones(
        'flats in South Bangalore but not South-East Bangalore'
      )
    ).toEqual({
      zones: ['South Bengaluru'],
      excluded: ['South-East Bengaluru'],
      rest: 'flats in',
    });
    expect(
      splitBengaluruZones('note: in South Bangalore, no lift').zones
    ).toEqual(['South Bengaluru']);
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
