import { describe, expect, it } from 'vitest';
import { floorLabel } from './floor-label';

describe('floorLabel', () => {
  it('names the floor with its ordinal and the building height', () => {
    expect(floorLabel({ floor_number: 4, total_floors: 31 })).toBe(
      '4th floor of 31'
    );
    expect(floorLabel({ floor_number: 1, total_floors: 12 })).toBe(
      '1st floor of 12'
    );
    expect(floorLabel({ floor_number: 22, total_floors: 31 })).toBe(
      '22nd floor of 31'
    );
    expect(floorLabel({ floor_number: 13, total_floors: 20 })).toBe(
      '13th floor of 20'
    );
    expect(floorLabel({ floor_number: 111 })).toBe('111th floor');
  });

  it('reads 0 as ground and negatives as basements', () => {
    expect(floorLabel({ floor_number: 0, total_floors: 4 })).toBe(
      'Ground floor of 4'
    );
    expect(floorLabel({ floor_number: -1 })).toBe('Basement');
    expect(floorLabel({ floor_number: -2 })).toBe('Basement 2');
  });

  it('drops a building height the floor contradicts', () => {
    expect(floorLabel({ floor_number: 9, total_floors: 4 })).toBe('9th floor');
  });

  it('says nothing when no floor is recorded', () => {
    expect(floorLabel({ floor_number: null, total_floors: 31 })).toBeNull();
    expect(floorLabel({})).toBeNull();
  });
});
