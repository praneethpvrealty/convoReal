import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;
let db: ReturnType<typeof memorySupabase>;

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
