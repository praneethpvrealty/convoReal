import { describe, expect, it } from 'vitest';

import {
  quickAddContactPayload,
  quickAddedContact,
  quickAddLabel,
  quickAddPrefill,
} from './quick-add';

describe('[CTM-023] quick add from a contact search', () => {
  it('prefills the phone from a typed number and the name otherwise', () => {
    expect(quickAddPrefill(' Vikram Rao ')).toEqual({
      name: 'Vikram Rao',
      phone: '',
      email: '',
    });
    expect(quickAddPrefill('+91 97006 06010')).toEqual({
      name: '',
      phone: '+91 97006 06010',
      email: '',
    });
    expect(quickAddPrefill('a@b.co')).toEqual({
      name: '',
      phone: '',
      email: 'a@b.co',
    });
    expect(quickAddPrefill('12')).toEqual({ name: '12', phone: '', email: '' });
    expect(quickAddPrefill('  ')).toEqual({ name: '', phone: '', email: '' });
  });

  it('labels the action with what was typed', () => {
    expect(quickAddLabel('Vi')).toBe('Add “Vi” as a new contact');
    expect(quickAddLabel('  ')).toBe('Add a new contact');
  });

  it('requires a name and a way to reach the contact', () => {
    expect(
      quickAddContactPayload({
        name: ' ',
        phone: '9900277111',
        classification: 'Buyer',
      })
    ).toEqual({ error: 'Enter the contact’s name' });
    expect(
      quickAddContactPayload({ name: 'Vi', phone: '', classification: 'Buyer' })
    ).toEqual({ error: 'Add a phone number or an email' });
    expect(
      quickAddContactPayload({
        name: 'Vi',
        phone: '12',
        classification: 'Buyer',
      })
    ).toHaveProperty('error');
  });

  it('normalises the number with the account country code', () => {
    const result = quickAddContactPayload(
      { name: ' Vikram ', phone: '99002 77111', classification: 'Owner' },
      '91'
    );
    expect(result).toEqual({
      payload: {
        name: 'Vikram',
        name_tag: null,
        phone: '+919900277111',
        email: null,
        classification: 'Owner',
      },
    });
    if ('payload' in result) {
      expect(quickAddedContact('c-1', result.payload)).toEqual({
        id: 'c-1',
        name: 'Vikram',
        phone: '+919900277111',
        email: null,
        name_tag: null,
        classification: 'Owner',
      });
    }
  });

  it('[CTM-024] carries a second name only when the caller supplies one', () => {
    expect(
      quickAddContactPayload({
        name: 'Dr Murali',
        secondName: ' Makam ',
        nameTag: 'Owner Hsr',
        phone: '9900277111',
        classification: 'Buyer',
      })
    ).toEqual({
      payload: {
        name: 'Dr Murali',
        second_name: 'Makam',
        name_tag: 'Owner Hsr',
        phone: '+919900277111',
        email: null,
        classification: 'Buyer',
      },
    });
    expect(
      quickAddContactPayload({
        name: 'Murali',
        secondName: ' ',
        phone: '9900277111',
        classification: 'Buyer',
      })
    ).toHaveProperty('payload.second_name', null);
  });
});
