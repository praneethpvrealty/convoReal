import { describe, expect, it } from 'vitest';
import type { LiveResult } from './protocol';
import { editLiveResults, liveScreenGroups } from './results';
import {
  liveTickedPeople,
  markLivePersonSent,
  tickLiveGroup,
  tickLivePerson,
} from './ticks';

const row = (id: string, tick?: boolean) => ({
  label: `Person ${id}`,
  subtitle: 'Buyer · Enquired',
  ref: { entity: 'contacts', id },
  ...(tick == null ? {} : { tick }),
});

const broadcast: LiveResult = {
  title: 'Broadcast to 2 people',
  groups: [
    { heading: 'Who gets it', items: [row('a', true), row('b', true)] },
    { heading: 'Weaker matches, not ticked', items: [row('c', false)] },
    { heading: 'Left out', items: [row('d')] },
  ],
  notes: [],
  broadcast: { name: 'Check in', message: 'Hello', contactIds: ['a', 'b'] },
};
const followUp: LiveResult = {
  ...broadcast,
  title: 'Message 2 people from your WhatsApp',
  broadcast: undefined,
  followUp: { broadcastId: 'x', name: 'Check in', message: 'Hello' },
};

describe('Helper Live ticks', () => {
  it('[CPL-043] sends exactly the people ticked on the card', () => {
    const added = tickLivePerson(broadcast, 'c');
    expect(added.title).toBe('Broadcast to 3 people');
    expect(added.broadcast?.contactIds).toEqual(['a', 'b', 'c']);
    const removed = tickLivePerson(added, 'a');
    expect(removed.broadcast?.contactIds).toEqual(['b', 'c']);
    expect(broadcast.broadcast?.contactIds).toEqual(['a', 'b']);
    const none = tickLiveGroup(broadcast, 0, false);
    expect(none.title).toBe('Broadcast: nobody ticked');
    expect(none.broadcast?.contactIds).toEqual([]);
  });

  it('[CPL-043] never ticks someone who was left out', () => {
    expect(tickLivePerson(broadcast, 'd').broadcast?.contactIds).toEqual([
      'a',
      'b',
    ]);
    expect(tickLiveGroup(broadcast, 2, true).broadcast?.contactIds).toEqual([
      'a',
      'b',
    ]);
  });

  it('[CPL-044] takes a person off the list once their message is sent', () => {
    const sent = markLivePersonSent(followUp, 'a');
    expect(sent.title).toBe('Message 1 person from your WhatsApp');
    expect(liveTickedPeople(sent)).toEqual([{ id: 'b', name: 'Person b' }]);
    expect(sent.groups[0].items[0]).toMatchObject({
      subtitle: 'Sent from your WhatsApp',
      tick: undefined,
    });
  });

  it('[CPL-043] carries only the ticked people into the next task, so nobody left out comes back', () => {
    expect(liveScreenGroups(tickLivePerson(broadcast, 'b'))).toEqual([
      { entity: 'contacts', ids: ['a'], heading: 'Who gets it', total: 1 },
    ]);
    expect(liveScreenGroups(tickLiveGroup(broadcast, 0, false))).toEqual([]);
  });

  it('[CPL-043] edits one kept result and leaves the others as they are', () => {
    const entries = [
      { task: 'one', result: broadcast },
      { task: 'two', result: followUp },
    ];
    const next = editLiveResults(entries, (result, index) =>
      index === 0 ? tickLivePerson(result, 'a') : result
    );
    expect(next[0].result.broadcast?.contactIds).toEqual(['b']);
    expect(next[1]).toBe(entries[1]);
  });
});
