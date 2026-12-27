import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const PROPERTY = '11111111-1111-4111-8111-111111111111';
const FOREIGN = '33333333-3333-4333-8333-333333333333';
const CONTACT = '22222222-2222-4222-8222-222222222222';
const OWNER = '44444444-4444-4444-8444-444444444444';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let ctx: Row;

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ctx,
  requireWriteRole: async () => {
    if (ctx.isReadOnly) throw new Error('read-only');
    return ctx;
  },
  toErrorResponse: (err: Error) =>
    Response.json(
      { error: err.message },
      { status: err.message === 'read-only' ? 403 : 500 }
    ),
}));

import { GET as GET_REPORT } from '../owner-report/route';
import { PUT } from './route';

function put(body: unknown, id = PROPERTY) {
  return PUT(
    new Request('http://localhost', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

function report() {
  return GET_REPORT(new Request('http://localhost'), {
    params: Promise.resolve({ id: PROPERTY }),
  });
}

beforeEach(() => {
  tables = {
    properties: [
      {
        id: PROPERTY,
        account_id: 'acc',
        listing_type: 'Sale',
        listing_source: 'owner',
        owner_contact_id: OWNER,
      },
      { id: FOREIGN, account_id: 'other' },
    ],
    contacts: [
      { id: CONTACT, account_id: 'acc' },
      { id: OWNER, account_id: 'acc', name: 'Sarigama', phone: '+614' },
    ],
    property_buyer_quotes: [],
  };
  ctx = {
    supabase: memorySupabase(tables, {
      property_audience: () => [],
      property_shortlist_count: () => 0,
    }),
    accountId: 'acc',
    userId: 'user',
    account: { name: 'Lake Realty' },
    isReadOnly: false,
  };
});

describe('PUT /api/properties/[id]/quotes', () => {
  it('[OLR-003] saves a quote and removes it again', async () => {
    const res = await put({ contact_id: CONTACT, amount: 14_200_000 });
    expect((await res.json()).data.label).toBe('₹1.42 Cr');
    expect(tables.property_buyer_quotes).toMatchObject([
      { account_id: 'acc', property_id: PROPERTY, contact_id: CONTACT },
    ]);
    await put({ contact_id: CONTACT, amount: null });
    expect(tables.property_buyer_quotes).toHaveLength(0);
  });

  it('[OLR-003] refuses bad amounts, other accounts and read-only members', async () => {
    for (const amount of [0, -5, '100', undefined]) {
      expect((await put({ contact_id: CONTACT, amount })).status).toBe(400);
    }
    expect(
      (await put({ contact_id: CONTACT, amount: 100 }, FOREIGN)).status
    ).toBe(404);
    ctx.isReadOnly = true;
    expect((await put({ contact_id: CONTACT, amount: 100 })).status).toBe(403);
    expect(tables.property_buyer_quotes).toHaveLength(0);
  });
});

describe('GET /api/properties/[id]/owner-report', () => {
  it('[OLR-004] answers with the report for an owner who can be messaged', async () => {
    const res = await report();
    expect(res.status).toBe(200);
    expect((await res.json()).data.owner.contact_id).toBe(OWNER);
  });

  it('[OLR-004] refuses agent listings, missing owners and do-not-contact owners', async () => {
    tables.properties[0].listing_source = 'agent';
    expect((await report()).status).toBe(409);
    tables.properties[0].listing_source = 'owner';
    tables.contacts[1].do_not_contact = true;
    expect((await report()).status).toBe(409);
    tables.properties[0].owner_contact_id = null;
    expect((await report()).status).toBe(409);
  });
});
