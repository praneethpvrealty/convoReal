import { describe, expect, it } from 'vitest';
import {
  createLiveEventReader,
  encodeLiveEvent,
  liveNextHint,
  liveResultToText,
  parseLiveEventLine,
  type LiveEvent,
} from './protocol';

describe('Helper Live protocol', () => {
  it('[CPL-038] says under an open card how the next words carry on from it', () => {
    const card = { title: 'Done', groups: [], notes: [] };
    expect(liveNextHint(card)).toBe('Ask a follow-up or start the next task.');
    expect(liveNextHint({ ...card, pick: { task: 'Send it' } })).toBe(
      'Name the one you mean, or tap it.'
    );
    expect(
      liveNextHint({ ...card, invoice: { contactId: 'c1', percent: 1 } })
    ).toBe('Ask for a change, like “add 18% GST”.');
  });

  it('[CPL-020] reassembles events split across network chunks', () => {
    const events: LiveEvent[] = [];
    const reader = createLiveEventReader((event) => events.push(event));
    const wire =
      encodeLiveEvent({ type: 'task', title: 'Find buyers' }) +
      encodeLiveEvent({ type: 'status', text: 'Searching' }) +
      JSON.stringify({ type: 'done' });
    reader.push(wire.slice(0, 20));
    reader.push(wire.slice(20, 55));
    reader.push(wire.slice(55));
    expect(events.map((event) => event.type)).toEqual(['task', 'status']);
    reader.end();
    expect(events.map((event) => event.type)).toEqual([
      'task',
      'status',
      'done',
    ]);
  });

  it('[CPL-020] ignores lines that are not events', () => {
    expect(parseLiveEventLine('')).toBeNull();
    expect(parseLiveEventLine('{"type":"other"}')).toBeNull();
    expect(parseLiveEventLine('<html>')).toBeNull();
  });

  it('[CPL-020] writes a result as plain text for the chat history', () => {
    expect(
      liveResultToText({
        title: '3 contacts',
        groups: [
          {
            heading: 'Buyers',
            items: [{ label: 'Asha', subtitle: 'HOT' }],
            total: 3,
          },
        ],
        notes: ['Some are tags only.'],
      })
    ).toBe(
      '3 contacts\n\nBuyers\n• Asha — HOT\n…and 2 more\n\nSome are tags only.'
    );
  });

  it('[CPL-031] keeps a written answer and a broadcast draft in the plain text', () => {
    expect(
      liveResultToText({
        title: 'Here is the answer',
        text: 'Open Inventory and press Add property.',
        groups: [],
        notes: [],
      })
    ).toBe('Here is the answer\n\nOpen Inventory and press Add property.');
    expect(
      liveResultToText({
        title: 'Broadcast to 2 people',
        groups: [{ items: [{ label: 'Selva' }] }],
        notes: [],
        broadcast: { name: 'Check in', message: 'Still keen?', contactIds: [] },
      })
    ).toBe('Broadcast to 2 people\n\nDraft: Still keen?\n• Selva');
  });
});
