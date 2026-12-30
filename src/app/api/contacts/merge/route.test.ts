import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;
let db: ReturnType<typeof memorySupabase>;
const RECORD_MERGES = [
  'merge_contact_property_shares',
  'merge_contact_listing_feedback',
  'merge_contact_journey',
  'merge_contact_deals',
  'merge_contact_property_likes',
  'merge_contact_property_ratings',
  'merge_contact_buyer_links',
  'merge_contact_referrals',
  'merge_contact_showcase_views',
];
const mergeRecords = vi.fn();

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: db,
    accountId: 'account-1',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => db,
}));

const removeContactPhotos = vi.hoisted(() => vi.fn());
vi.mock('@/lib/contacts/photo-storage', () => ({ removeContactPhotos }));

import { POST } from './route';

function contact(id: string): Row {
  return {
    id,
    account_id: 'account-1',
    name: 'Abhishek',
    phone: '+919845919713',
    secondary_phones: [],
    is_merged: false,
    areas_of_interest: [],
    property_interests: [],
  };
}

describe('POST /api/contacts/merge', () => {
  beforeEach(() => {
    mergeRecords.mockReset();
    tables = {
      contacts: [contact('keep'), contact('dupe')],
      properties: [
        { id: 'hbr', account_id: 'account-1', owner_contact_id: 'keep' },
        { id: 'hsr', account_id: 'account-1', owner_contact_id: 'dupe' },
        { id: 'foreign', account_id: 'account-2', owner_contact_id: 'dupe' },
      ],
    };
    tables.property_buyer_quotes = [
      {
        account_id: 'account-1',
        property_id: 'hbr',
        contact_id: 'dupe',
        amount: 100,
      },
    ];
    db = memorySupabase(tables, {
      merge_contact_conversations: () => null,
      ...Object.fromEntries(
        RECORD_MERGES.map((name) => [
          name,
          (args: Row) => {
            mergeRecords(name, args, tables.contacts[1].is_merged);
            return null;
          },
        ])
      ),
    });
  });

  it('[CTM-001] hands the duplicate’s listings to the surviving contact', async () => {
    const res = await POST(
      new Request('http://localhost/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
      }) as never
    );
    expect(res.status).toBe(200);
    const owners = Object.fromEntries(
      tables.properties.map((p) => [p.id, p.owner_contact_id])
    );
    expect(owners).toEqual({ hbr: 'keep', hsr: 'keep', foreign: 'dupe' });
    expect(tables.contacts.find((c) => c.id === 'dupe')).toMatchObject({
      is_merged: true,
      merged_into_id: 'keep',
    });
  });

  describe('[PRP-107] [PRP-108] [PRP-109] [PRP-110] [PLS-024] [PLS-025] the duplicate’s listing and portal records', () => {
    const merge = () =>
      POST(
        new Request('http://localhost/api/contacts/merge', {
          method: 'POST',
          body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
        }) as never
      );

    it('move to the surviving contact before the duplicate is hidden', async () => {
      expect((await merge()).status).toBe(200);
      expect(mergeRecords.mock.calls).toEqual(
        RECORD_MERGES.map((name) => [
          name,
          {
            p_account_id: 'account-1',
            p_source_contact_id: 'dupe',
            p_target_contact_id: 'keep',
          },
          false,
        ])
      );
    });

    it.each(RECORD_MERGES)('stop the merge when %s fails', async (failing) => {
      const rpc = db.rpc;
      db.rpc = (async (name: string, args: Row) =>
        name === failing
          ? { data: null, error: new Error('refused') }
          : rpc(name, args)) as typeof rpc;
      expect((await merge()).status).toBe(500);
      expect(tables.contacts[1].is_merged).toBe(false);
    });
  });

  describe('[CTM-027] the contact photo', () => {
    const merge = () =>
      POST(
        new Request('http://localhost/api/contacts/merge', {
          method: 'POST',
          body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
        }) as never
      );

    beforeEach(() => {
      removeContactPhotos.mockClear();
      tables.contacts[1].avatar_url = 'contact-photos/account-1/dupe.jpg';
    });

    it('moves to a surviving contact without one, file and all', async () => {
      await merge();
      expect(tables.contacts.map((c) => c.avatar_url)).toEqual([
        'contact-photos/account-1/dupe.jpg',
        null,
      ]);
      expect(removeContactPhotos).not.toHaveBeenCalled();
    });

    it("keeps the surviving contact's own and removes the other file", async () => {
      tables.contacts[0].avatar_url = 'contact-photos/account-1/keep.jpg';
      await merge();
      expect(tables.contacts.map((c) => c.avatar_url)).toEqual([
        'contact-photos/account-1/keep.jpg',
        null,
      ]);
      expect(removeContactPhotos).toHaveBeenCalledExactlyOnceWith('account-1', [
        'contact-photos/account-1/dupe.jpg',
      ]);
    });

    it('reports a merge that could not finish, and keeps the file on retry', async () => {
      const from = db.from;
      db.from = ((table: string) => {
        const query = from(table);
        const update = query.update;
        query.update = ((row: Row) =>
          row.is_merged
            ? {
                eq: async () => ({ data: null, error: new Error('timed out') }),
              }
            : update(row)) as typeof update;
        return query;
      }) as typeof from;
      expect((await merge()).status).toBe(500);
      expect(tables.contacts[1].is_merged).toBe(false);

      db.from = from;
      expect((await merge()).status).toBe(200);
      expect(tables.contacts.map((c) => c.avatar_url)).toEqual([
        'contact-photos/account-1/dupe.jpg',
        null,
      ]);
      expect(removeContactPhotos).not.toHaveBeenCalled();
    });
  });

  it('[CNV-018] moves a STOP hold to the surviving contact', async () => {
    const heldAt = '2026-12-22T14:01:55Z';
    tables.contacts[1].stop_asked_at = heldAt;
    await POST(
      new Request('http://localhost/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
      }) as never
    );
    expect(tables.contacts.map((c) => c.stop_asked_at)).toEqual([heldAt, null]);
  });

  it('[CNV-018] keeps the opt-out of a duplicate who stopped all messages', async () => {
    Object.assign(tables.contacts[1], {
      is_dead: true,
      dead_at: '2026-12-20T10:00:00Z',
      dead_reason: 'stop_alerts',
    });
    await POST(
      new Request('http://localhost/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
      }) as never
    );
    expect(tables.contacts[0]).toMatchObject({
      id: 'keep',
      is_dead: true,
      dead_reason: 'stop_alerts',
      buyer_alerts_consent: 'declined',
    });
    expect(tables.contact_notes).toEqual([
      expect.objectContaining({
        contact_id: 'keep',
        note_text: expect.stringContaining('replied STOP to all messages'),
      }),
    ]);
  });

  describe('[CNV-018] a duplicate who refused alerts', () => {
    const say = (contactId: string, text: string, at: string) => {
      tables.messages.push({
        conversation_id: `conv-${contactId}`,
        sender_type: 'customer',
        content_text: text,
        created_at: at,
      });
    };
    const merge = () =>
      POST(
        new Request('http://localhost/api/contacts/merge', {
          method: 'POST',
          body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
        }) as never
      );

    beforeEach(() => {
      tables.messages = [];
      tables.conversations = ['keep', 'dupe'].map((id) => ({
        id: `conv-${id}`,
        account_id: 'account-1',
        contact_id: id,
      }));
      tables.contacts[0].buyer_alerts_consent = 'granted';
      tables.contacts[1].buyer_alerts_consent = 'declined';
    });

    it('turns alerts off on the surviving contact and says why', async () => {
      expect((await merge()).status).toBe(200);
      expect(tables.contacts[0].buyer_alerts_consent).toBe('declined');
      expect(tables.contact_notes[0].note_text).toContain(
        'opted out of alerts'
      );
    });

    it.each(['closed_enquiry', 'stop_alerts'])(
      'respects a START ALERTS sent after a %s',
      async (reason) => {
        Object.assign(tables.contacts[1], {
          is_dead: true,
          dead_reason: reason,
          dead_at: '2026-08-10T12:30:00Z',
        });
        say('keep', 'START ALERTS', '2026-09-12T12:27:00Z');
        await merge();
        expect(tables.contacts[0].buyer_alerts_consent).toBe('granted');
        expect(tables.contacts[0].is_dead).not.toBe(true);
      }
    );

    it.each(['STOP ALERTS', 'Stop.'])(
      'keeps a %s sent on a closed duplicate after the START ALERTS',
      async (text) => {
        Object.assign(tables.contacts[1], {
          is_dead: true,
          dead_reason: 'closed_enquiry',
          dead_at: '2026-08-10T12:30:00Z',
        });
        say('keep', 'START ALERTS', '2026-09-12T12:27:00Z');
        say('dupe', text, '2026-10-01T00:00:00Z');
        await merge();
        expect(tables.contacts[0].buyer_alerts_consent).toBe('declined');
      }
    );

    it('respects a START ALERTS sent after a STOP ALERTS', async () => {
      say('dupe', '🔘 Button: "STOP ALERTS"', '2026-08-10T12:30:00Z');
      say('keep', 'start alerts', '2026-09-12T12:27:00Z');
      await merge();
      expect(tables.contacts[0].buyer_alerts_consent).toBe('granted');
    });

    it.each([
      ['the refusal came later', 'STOP ALERTS', '2026-10-01T00:00:00Z'],
      [
        'the refusal cannot be dated',
        'no alert please',
        '2026-08-01T00:00:00Z',
      ],
    ])('keeps the refusal when %s', async (_case, text, at) => {
      say('dupe', text, at);
      say('keep', 'START ALERTS', '2026-09-12T12:27:00Z');
      await merge();
      expect(tables.contacts[0].buyer_alerts_consent).toBe('declined');
    });
  });

  it('[CNV-018] stops the merge when the surviving contact cannot be updated', async () => {
    const from = db.from.bind(db);
    db.from = ((table: string) => {
      const query = from(table);
      if (table !== 'contacts') return query;
      const refused = {
        eq: () => refused,
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: null, error: new Error('refused') }),
      };
      const update = query.update.bind(query);
      return Object.assign(query, {
        update: (patch: Row) =>
          'secondary_phones' in patch ? refused : update(patch),
      });
    }) as typeof db.from;
    const res = await POST(
      new Request('http://localhost/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
      }) as never
    );
    expect(res.status).toBe(500);
    expect(tables.contacts[1].is_merged).toBe(false);
  });

  it('[OLR-006] moves the duplicate’s quotes to the surviving contact', async () => {
    await POST(
      new Request('http://localhost/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
      }) as never
    );
    expect(tables.property_buyer_quotes).toMatchObject([
      { property_id: 'hbr', contact_id: 'keep', amount: 100 },
    ]);
  });

  it('[OLR-006] stops the merge when the duplicate’s quotes cannot be cleared', async () => {
    const from = db.from.bind(db);
    db.from = ((table: string) => {
      const query = from(table);
      if (table !== 'property_buyer_quotes') return query;
      const refused = {
        eq: () => refused,
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: null, error: new Error('refused') }),
      };
      return Object.assign(query, { delete: () => refused });
    }) as typeof db.from;
    const res = await POST(
      new Request('http://localhost/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId: 'dupe', targetId: 'keep' }),
      }) as never
    );
    expect(res.status).toBe(500);
    expect(tables.contacts.find((c) => c.id === 'dupe')?.is_merged).not.toBe(
      true
    );
  });
});
