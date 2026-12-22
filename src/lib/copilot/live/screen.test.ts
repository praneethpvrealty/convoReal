import { describe, expect, it } from 'vitest';
import { pointsAtScreen, readLiveScreen } from './screen';

const id = (n: number) =>
  `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

describe('Helper Live screen context', () => {
  it('[CPL-027] accepts only known kinds and record ids, within bounds', () => {
    const ids = Array.from({ length: 140 }, (_, index) => id(index));
    const groups = readLiveScreen([
      { entity: 'contacts', ids: [id(1), id(1), 'x; drop', 7], total: 9 },
      { entity: 'secrets', ids: [id(1)] },
      { entity: 'deals', ids, heading: 'a\nb', source: 'x'.repeat(900) },
      { entity: 'tasks', ids: [] },
      { entity: 'events', ids: [id(2)] },
    ]);
    expect(groups.map((group) => group.entity)).toEqual(['contacts', 'deals']);
    expect(groups[0]).toEqual({ entity: 'contacts', ids: [id(1)], total: 9 });
    expect(groups[1].ids).toHaveLength(100);
    expect(groups[1].heading).toBe('a b');
    expect(groups[1].source).toHaveLength(300);
    expect(readLiveScreen('nope')).toEqual([]);
  });

  it('[CPL-027] tells an instruction about the list from one naming a person', () => {
    expect(pointsAtScreen('message the first three')).toBe(true);
    expect(pointsAtScreen('remind me to call them tomorrow')).toBe(true);
    expect(pointsAtScreen('Site visit with Ramesh tomorrow at 5 pm')).toBe(
      false
    );
  });
});
