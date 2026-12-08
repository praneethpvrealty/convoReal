import { describe, expect, it } from 'vitest';
import { toRoomCount } from './room-count';

describe('[PRP-081] room counts fit the integer bedroom and bathroom columns', () => {
  it('saves a half BHK as its whole-room count', () => {
    expect(toRoomCount(3.5)).toBe(3);
    expect(toRoomCount(2.5)).toBe(2);
  });

  it('keeps whole counts unchanged', () => {
    expect(toRoomCount(3)).toBe(3);
    expect(toRoomCount(0)).toBe(0);
  });

  it('reads a numeric string the AI draft carried as text', () => {
    expect(toRoomCount('3')).toBe(3);
    expect(toRoomCount(' 2.5 ')).toBe(2);
  });

  it('drops anything that is not a usable count', () => {
    expect(toRoomCount(null)).toBeNull();
    expect(toRoomCount(undefined)).toBeNull();
    expect(toRoomCount('')).toBeNull();
    expect(toRoomCount('3 BHK')).toBeNull();
    expect(toRoomCount(Number.NaN)).toBeNull();
    expect(toRoomCount(-1)).toBeNull();
    expect(toRoomCount(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
