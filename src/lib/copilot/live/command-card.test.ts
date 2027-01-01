import { describe, expect, it } from 'vitest';
import {
  LIVE_COMMAND_NOTE,
  LIVE_COMMAND_OPEN,
  LIVE_COMMAND_SAVED,
  liveCommandCard,
  liveCommandProposal,
  liveCommandRevised,
  liveCommandSaid,
  liveCommandSaved,
  liveHistoryText,
  readLiveCommandReply,
} from './command-card';
import { liveNextHint } from './protocol';

const todo = {
  id: 'a1',
  type: 'create_task' as const,
  title: 'Call Kiran',
  description: '',
  confirmLabel: 'Add to-do',
  fields: [{ label: 'Due', value: 'Tomorrow' }],
};

describe('a Helper change shown in the Live card', () => {
  it('[CPL-058] takes only a single card of fields', () => {
    expect(liveCommandProposal({ actions: [todo] })).toBe(todo);
    expect(liveCommandProposal({ action: todo })).toBe(todo);
    expect(liveCommandProposal({})).toBeNull();
    expect(liveCommandProposal({ actions: [todo, todo] })).toBeNull();
    expect(
      liveCommandProposal({
        action: {
          id: 'a2',
          type: 'share_property',
          title: 'Share',
          description: '',
          confirmLabel: 'Open Share',
          entity: { kind: 'property', id: 'p1', label: 'Plot' },
          navigateTo: '/inventory',
        },
      })
    ).toBeNull();
  });

  it('[CPL-058] keeps what was asked on a waiting card until it is saved', () => {
    const card = liveCommandCard(todo, 'Check and confirm.', {
      said: 'Remind me to call Kiran tomorrow',
    });
    expect(card.notes).toEqual([LIVE_COMMAND_NOTE]);
    expect(liveCommandSaid(liveHistoryText(card))).toBe(
      'Remind me to call Kiran tomorrow'
    );
    expect(liveNextHint(card)).toBe(
      'Say a change, like “make it 11 am”, or confirm.'
    );
    expect(
      liveCommandSaid(liveHistoryText(liveCommandCard(todo, 'Check.')))
    ).toBeNull();

    const saved = liveCommandSaved(card, '/calendar?todo=t1');
    expect(saved.command).toBeUndefined();
    expect(saved.summary).toBe(LIVE_COMMAND_SAVED);
    expect(saved.groups.at(-1)).toEqual({
      items: [{ label: LIVE_COMMAND_OPEN, navigateTo: '/calendar?todo=t1' }],
    });
    expect(liveCommandSaid(liveHistoryText(saved))).toBeNull();
    expect(liveNextHint(saved)).toBe('Ask a follow-up or start the next task.');
    expect(liveCommandSaved(card, '').groups).toEqual(card.groups);
  });

  it('[CPL-058] keeps what was asked when the card is too long for the conversation', () => {
    const long = liveCommandCard(
      {
        ...todo,
        fields: Array.from({ length: 30 }, (_, index) => ({
          label: `Field ${index}`,
          value: 'A value that takes some room on the card',
        })),
      },
      '',
      { said: 'Add a plot in Devanahalli for 80 lakh' }
    );
    const text = liveHistoryText(long);
    expect(text.length).toBeLessThanOrEqual(500);
    expect(liveCommandSaid(text)).toBe('Add a plot in Devanahalli for 80 lakh');
  });

  it('[CPL-058] adds each correction, dropping the oldest when there are too many', () => {
    const once = liveCommandRevised(
      'Schedule a visit with Ramesh.',
      'Make it 11 am.'
    );
    expect(once).toBe(
      'Schedule a visit with Ramesh. Correction: Make it 11 am'
    );
    let said = 'Schedule a visit with Ramesh';
    for (let round = 1; round <= 12; round += 1) {
      said = liveCommandRevised(
        said,
        `move it to the ${round}th and bring the papers`
      );
    }
    expect(said.length).toBeLessThanOrEqual(320);
    expect(said.startsWith('Schedule a visit with Ramesh. Correction: ')).toBe(
      true
    );
    expect(said.endsWith('move it to the 12th and bring the papers')).toBe(
      true
    );
    expect(said).not.toContain('the 1th');
  });

  it('[CPL-058] keeps what was asked when the Helper still needs a detail', () => {
    const card = {
      title: 'Here is the answer',
      text: 'To add this contact I still need: Phone number.',
      groups: [],
      notes: [],
      pending: 'Add lead name Prajwal Kumar',
    };
    expect(liveHistoryText(card)).toBe(
      `To add this contact I still need: Phone number.\nAsked: Add lead name Prajwal Kumar\n${LIVE_COMMAND_NOTE}`
    );
    expect(liveCommandSaid(liveHistoryText(card))).toBe(
      'Add lead name Prajwal Kumar'
    );
    expect(liveNextHint(card)).toBe(
      'Say what is missing. It joins what you asked.'
    );
  });

  it('[CPL-031] passes a written answer on in its own words', () => {
    expect(
      liveHistoryText({
        title: 'Answer',
        text: 'Two visits are booked.',
        groups: [],
        notes: [],
      })
    ).toBe('Two visits are booked.');
  });

  it('[CPL-058] reads the answer to a confirm', () => {
    expect(
      readLiveCommandReply(true, { data: { navigateTo: '/calendar' } })
    ).toEqual({ navigateTo: '/calendar' });
    expect(readLiveCommandReply(true, { data: {} })).toEqual({
      navigateTo: '',
    });
    expect(
      readLiveCommandReply(false, { error: 'This card expired.' })
    ).toEqual({ error: 'This card expired.' });
    expect(readLiveCommandReply(false, null)).toEqual({
      error: 'Could not save this. Try again.',
    });
  });
});
