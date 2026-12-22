import { describe, expect, it } from 'vitest';
import {
  mergeEntities,
  pointsAtScreen,
  readLivePicked,
  readLiveScreen,
} from './screen';

const id = (n: number) =>
  `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

describe('Helper Live screen context', () => {
  it('[CPL-030] accepts a tapped choice only as a known kind and a record id', () => {
    expect(readLivePicked({ entity: 'properties', id: id(3) })).toEqual({
      entity: 'properties',
      id: id(3),
    });
    expect(readLivePicked({ entity: 'secrets', id: id(3) })).toBeNull();
    expect(readLivePicked({ entity: 'properties', id: 'x; drop' })).toBeNull();
    expect(readLivePicked(null)).toBeNull();
  });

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

  it.each([
    'message the first three',
    'remind me to call them tomorrow',
    'Schedule a site visit with the second one tomorrow at 5 pm',
    'Add a task for the last person',
    'Create an event for this buyer',
    'Call the first.',
    'Add a follow-up for everyone on the list',
  ])('[CPL-027] reads "%s" as being about the list', (message) => {
    expect(pointsAtScreen(message)).toBe(true);
  });

  it.each([
    'Site visit with Ramesh tomorrow at 5 pm',
    'Add a calendar event for following up with Varun Somani about his budget',
    'Remind me to call Asha about her loan in the last week of January',
    'Schedule one call each with Ravi and Meena, both on the 1st',
    'Add a note that Ravi was quiet for the last 3 days',
  ])('[CPL-027] leaves "%s" to the Helper', (message) => {
    expect(pointsAtScreen(message)).toBe(false);
  });

  it('[CPL-027] keeps the listing a message names beside the people picked', () => {
    const listing = { kind: 'property' as const, id: 'p1', label: 'PV-123' };
    const asha = { kind: 'contact' as const, id: 'c1', label: 'Asha' };
    const bala = { kind: 'contact' as const, id: 'c2', label: 'Bala' };
    expect(mergeEntities([listing, asha], [asha, bala])).toEqual([
      listing,
      asha,
      bala,
    ]);
  });
});
