import { describe, expect, it } from 'vitest';
import {
  MAX_SEND_LIST,
  NO_SEND_LIST_EDITS,
  addSendListPeople,
  canUseSendList,
  filterSendList,
  sendListCountLabel,
  sendListLeftOutNote,
  sendListPeople,
  sendListSaveLabel,
  sendListSummary,
  splitSendListPicks,
  toggleSendListPerson,
  type SendListPerson,
} from './send-list';

function person(
  id: string,
  extra: Partial<SendListPerson> = {}
): SendListPerson {
  return {
    id,
    name: `Person ${id}`,
    name_tag: null,
    phone: `+9198765432${id.padStart(2, '0')}`,
    skip: null,
    ...extra,
  };
}

const loaded = [person('1'), person('2'), person('3')];

describe('broadcast send list', () => {
  it('[BRC-004] takes people off and puts them back without losing the row', () => {
    const off = toggleSendListPerson(NO_SEND_LIST_EDITS, '2');
    expect(sendListSummary(loaded, off)).toEqual({
      ids: ['1', '3'],
      receiving: 2,
      changed: true,
    });
    expect(sendListPeople(loaded, off)).toHaveLength(3);
    expect(sendListSummary(loaded, toggleSendListPerson(off, '2'))).toEqual({
      ids: ['1', '2', '3'],
      receiving: 3,
      changed: false,
    });
  });

  it('[BRC-004] adds each person once, and re-adding someone taken off puts them back', () => {
    const off = toggleSendListPerson(NO_SEND_LIST_EDITS, '1');
    const picks = splitSendListPicks(loaded, ['1', '9']);
    expect(picks.listed.map((p) => p.id)).toEqual(['1']);
    expect(picks.newIds).toEqual(['9']);

    const edits = addSendListPeople(off, [person('9'), ...picks.listed]);
    const again = addSendListPeople(edits, [person('9')]);
    expect(sendListSummary(loaded, again).ids).toEqual(['9', '1', '2', '3']);
  });

  it('[BRC-004] counts a swap of one person for another as a change', () => {
    const edits = addSendListPeople(
      toggleSendListPerson(NO_SEND_LIST_EDITS, '3'),
      [person('9')]
    );
    const summary = sendListSummary(loaded, edits);
    expect(summary.ids).toHaveLength(loaded.length);
    expect(summary.changed).toBe(true);
  });

  it('[BRC-004] says how many on the list a filter will leave out', () => {
    const people = [person('1'), person('2', { skip: 'not_opted_in' })];
    expect(
      sendListCountLabel(sendListSummary(people, NO_SEND_LIST_EDITS))
    ).toBe('2 people on the list, 1 will get it');
    expect(
      sendListCountLabel(sendListSummary([person('1')], NO_SEND_LIST_EDITS))
    ).toBe('1 person on the list');
    expect(sendListLeftOutNote(0)).toBeNull();
    expect(sendListLeftOutNote(2)).toContain('2 people can’t get broadcasts');
  });

  it('[BRC-004] offers Done when nothing changed and refuses an empty list', () => {
    expect(sendListSaveLabel(sendListSummary(loaded, NO_SEND_LIST_EDITS))).toBe(
      'Done'
    );
    expect(
      sendListSaveLabel(
        sendListSummary(loaded, toggleSendListPerson(NO_SEND_LIST_EDITS, '1'))
      )
    ).toBe('Use this list (2)');
    expect(
      sendListSaveLabel(
        sendListSummary(
          [person('1')],
          toggleSendListPerson(NO_SEND_LIST_EDITS, '1')
        )
      )
    ).toBe('Keep at least one person');
  });

  it('[BRC-004] cannot use a list that re-ticking pushed over the limit', () => {
    const full = Array.from({ length: MAX_SEND_LIST }, (_, i) =>
      person(String(i))
    );
    const swapped = addSendListPeople(
      toggleSendListPerson(NO_SEND_LIST_EDITS, '0'),
      [person('new')]
    );
    expect(canUseSendList(sendListSummary(full, swapped))).toBe(true);
    const over = sendListSummary(full, toggleSendListPerson(swapped, '0'));
    expect(canUseSendList(over)).toBe(false);
    expect(sendListSaveLabel(over)).toBe('Take off 1 person to use this list');
    expect(
      canUseSendList(
        sendListSummary(
          [person('1')],
          toggleSendListPerson(NO_SEND_LIST_EDITS, '1')
        )
      )
    ).toBe(false);
  });

  it('finds people by name, tag or phone digits', () => {
    const people = [
      person('1', { name: 'Asha Rao' }),
      person('2', { name: 'Ravi', name_tag: 'Bank DSA' }),
      person('3', { name: null, phone: '+91 97006 06010' }),
    ];
    const ids = (query: string) =>
      filterSendList(people, query).map((p) => p.id);
    expect(ids('  asha  ')).toEqual(['1']);
    expect(ids('dsa')).toEqual(['2']);
    expect(ids('9700606')).toEqual(['3']);
    expect(ids('')).toEqual(['1', '2', '3']);
  });
});
