import { describe, expect, it } from 'vitest';

import { busiestAreaPins } from './map-focus';

const pin = (id: string, latitude: number, longitude: number) => ({
  id,
  latitude,
  longitude,
});

const bengaluru = [
  pin('indiranagar', 12.9784, 77.6408),
  pin('whitefield', 12.9698, 77.75),
  pin('sarjapur', 12.8758, 77.7785),
  pin('hebbal', 13.0358, 77.597),
];
const mysuru = [
  pin('vv-mohalla', 12.3216, 76.6266),
  pin('hebbal-mysuru', 12.3577, 76.6),
];
const florida = pin('misplaced', 28.4427, -81.2138);

const ids = (pins: { id: string }[]) => pins.map((p) => p.id).sort();

describe('[UIX-045] busiestAreaPins', () => {
  it('opens on the city with the most listings', () => {
    expect(ids(busiestAreaPins([...mysuru, ...bengaluru]))).toEqual(
      ids(bengaluru)
    );
  });

  it('is not pulled across the world by one misplaced listing', () => {
    expect(ids(busiestAreaPins([florida, ...bengaluru]))).toEqual(
      ids(bengaluru)
    );
  });

  it('keeps every pin when they all sit in one city', () => {
    expect(busiestAreaPins(bengaluru)).toHaveLength(bengaluru.length);
  });

  it('keeps every pin when no two are near each other', () => {
    const scattered = [bengaluru[0], mysuru[0], florida];
    expect(busiestAreaPins(scattered)).toEqual(scattered);
  });

  it('handles no pins and a single pin', () => {
    expect(busiestAreaPins([])).toEqual([]);
    expect(busiestAreaPins([florida])).toEqual([florida]);
  });
});
