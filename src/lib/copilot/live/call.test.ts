import { describe, expect, it } from 'vitest';
import { liveCallContactId, liveCallLabel, readLiveCallContact } from './call';
import type { LiveResult, LiveResultItem } from './protocol';

const card: LiveResult = { title: '2 buyers', groups: [], notes: [] };
const person: LiveResultItem = {
  label: 'Anand Rao',
  navigateTo: '/contacts?contactId=c1',
  ref: { entity: 'contacts', id: 'c1' },
};

describe('calling from a Helper Live row', () => {
  it('[CPL-061] offers Call on a contact row only', () => {
    expect(liveCallContactId(card, person)).toBe('c1');
    expect(liveCallLabel(person)).toBe('Call Anand Rao');
    expect(
      liveCallContactId(card, {
        label: 'Corner site',
        ref: { entity: 'properties', id: 'p1' },
      })
    ).toBeNull();
    expect(liveCallContactId(card, { label: 'Open the contact' })).toBeNull();
    expect(liveCallContactId(card, { ...person, tick: true })).toBeNull();
    expect(liveCallContactId(card, { ...person, tick: false })).toBeNull();
    expect(
      liveCallContactId(
        { ...card, pick: { task: 'Share it with one of them' } },
        person
      )
    ).toBeNull();
  });

  it('[CPL-061] dials only a contact that has a number', () => {
    expect(
      readLiveCallContact({
        id: 'c1',
        name: ' Anand Rao ',
        phone: ' +919845012345 ',
      })
    ).toEqual({ id: 'c1', name: 'Anand Rao', phone: '+919845012345' });
    expect(
      readLiveCallContact({ id: 'c1', name: null, phone: '98450' })
    ).toEqual({
      id: 'c1',
      name: null,
      phone: '98450',
    });
    for (const row of [
      null,
      'c1',
      { id: 'c1', name: 'Anand', phone: null },
      { id: 'c1', name: 'Anand', phone: '   ' },
      { name: 'Anand', phone: '98450' },
    ]) {
      expect(readLiveCallContact(row)).toBeNull();
    }
  });
});
