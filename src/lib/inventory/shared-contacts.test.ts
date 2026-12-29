import { describe, expect, it } from 'vitest';

import {
  sharedChannelLabel,
  toSharedContacts,
  type SharedContactRow,
} from './shared-contacts';

const row = (
  id: string,
  over: Partial<SharedContactRow> = {}
): SharedContactRow => ({
  contact_id: id,
  channel: 'whatsapp',
  created_at: '2026-12-01T00:00:00Z',
  last_shared_at: null,
  contact: {
    name: id,
    phone: '+919000000000',
    classification: 'Owner & Buyer',
    name_tag: null,
  },
  ...over,
});

describe('[PRP-105] shared contacts', () => {
  it('orders by the last share and falls back to the first', () => {
    const list = toSharedContacts([
      row('first-only'),
      row('resent', { last_shared_at: '2026-12-25T00:00:00Z' }),
    ]);
    expect(list.map((c) => c.contactId)).toEqual(['resent', 'first-only']);
    expect(list[1].sharedAt).toBe('2026-12-01T00:00:00Z');
  });

  it('leaves out a contact the caller cannot read', () => {
    expect(toSharedContacts([row('hidden', { contact: null })])).toEqual([]);
  });

  it('names the channel', () => {
    expect(sharedChannelLabel('email')).toBe('Email');
    expect(sharedChannelLabel('whatsapp')).toBe('WhatsApp');
  });
});
