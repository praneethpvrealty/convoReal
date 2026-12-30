import { describe, expect, it } from 'vitest';

import {
  mergedIntoIds,
  sharedContactSummary,
  toSharedContacts,
  type SharedContactRecord,
  type SharedContactRow,
} from './shared-contacts';

const contact = (
  id: string,
  over: Partial<SharedContactRecord> = {}
): SharedContactRecord => ({
  id,
  name: id,
  phone: '+910000000000',
  classification: 'Owner & Buyer',
  name_tag: null,
  is_merged: false,
  merged_into_id: null,
  ...over,
});

const row = (
  record: SharedContactRecord | null,
  over: Partial<SharedContactRow> = {}
): SharedContactRow => ({
  channel: 'whatsapp',
  created_at: '2026-12-01T00:00:00Z',
  last_shared_at: null,
  contact: record,
  ...over,
});

describe('[PRP-105] shared contacts', () => {
  it('orders by the last share and falls back to the first', () => {
    const list = toSharedContacts([
      row(contact('first-only')),
      row(contact('resent'), { last_shared_at: '2026-12-25T00:00:00Z' }),
    ]);
    expect(list.map((c) => c.contactId)).toEqual(['resent', 'first-only']);
    expect(list[1].sharedAt).toBe('2026-12-01T00:00:00Z');
  });

  it('leaves out a contact the caller cannot read', () => {
    expect(toSharedContacts([row(null)])).toEqual([]);
  });

  it('lists a merged contact once, under the one that was kept', () => {
    const rows = [
      row(contact('kept'), {
        channel: 'whatsapp',
        created_at: '2026-12-10T00:00:00Z',
        last_shared_at: '2026-12-20T00:00:00Z',
      }),
      row(contact('gone', { is_merged: true, merged_into_id: 'kept' }), {
        channel: 'email',
        created_at: '2026-12-02T00:00:00Z',
      }),
    ];
    expect(mergedIntoIds(rows)).toEqual(['kept']);
    for (const order of [rows, [...rows].reverse()]) {
      expect(toSharedContacts(order, [contact('kept')])).toEqual([
        expect.objectContaining({
          contactId: 'kept',
          firstChannel: 'email',
          firstSharedAt: '2026-12-02T00:00:00Z',
          sharedAt: '2026-12-20T00:00:00Z',
        }),
      ]);
    }
  });

  it('leaves out a merged contact whose kept record the caller cannot read', () => {
    const gone = contact('gone', { is_merged: true, merged_into_id: 'kept' });
    expect(toSharedContacts([row(gone)], [])).toEqual([]);
  });

  it('never pairs the first channel with the last time as one event', () => {
    const date = () => '25 Dec';
    expect(
      sharedContactSummary({ firstChannel: 'email', sharedAt: 'x' }, date)
    ).toBe('Last shared 25 Dec · First sent by email');
    expect(
      sharedContactSummary({ firstChannel: 'whatsapp', sharedAt: null }, date)
    ).toBe('First sent by WhatsApp');
  });
});
