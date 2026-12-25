import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SOLD = '33333333-3333-4333-8333-333333333333';
const DRAFT = '44444444-4444-4444-8444-444444444444';
const BUYERS_ONLY = '55555555-5555-4555-8555-555555555555';
const CONTACT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const rows = [
  {
    id: B,
    title: 'BTM plot',
    type: 'Commercial Plot',
    price: 52_800_000,
    sublocality: 'BTM 4th Stage',
    location: '12, 5th Cross, BTM 4th Stage',
    property_code: 'PROP-3011',
    is_published: true,
    status: 'Available',
  },
  {
    id: A,
    title: 'Owner’s building opposite the metro',
    type: 'Commercial Building',
    price: 54_000_000,
    sublocality: 'Mangamapalya',
    showcase_visibility: 'teaser',
    property_code: 'PROP-2053',
    is_published: true,
    status: 'Under Contract',
  },
  { id: SOLD, property_code: 'PROP-1645', is_published: true, status: 'Sold' },
  {
    id: DRAFT,
    property_code: 'PROP-9',
    is_published: false,
    status: 'Available',
  },
  {
    id: BUYERS_ONLY,
    title: 'Direct client villa',
    property_code: 'PROP-77',
    is_published: true,
    status: 'Available',
    showcase_audience: 'buyers_only',
  },
];

let inserts: Array<Record<string, unknown>>;
let reads: Array<{ account: unknown; ids: unknown }>;
let insertError: { message: string } | null;
let limited: boolean;
let refused: boolean;
let settings: {
  data: { currency: string } | null;
  error: { message: string } | null;
};
let roleAsked: string | null;
let contact: Record<string, unknown> | null;
let contactError: { message: string } | null;
let contactReads: Array<Record<string, unknown>>;

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async (min: string) => {
    roleAsked = min;
    if (refused) throw new Error('Read-only members cannot make changes.');
    return account;
  },
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: refused ? 403 : 500 }
    ),
}));

const account = {
  accountId: 'acc-1',
  userId: 'user-1',
  supabase: {
    from: (table: string) =>
      table === 'properties'
        ? {
            select: () => ({
              eq: (_column: string, account: unknown) => ({
                in: (_id: string, ids: string[]) => {
                  reads.push({ account, ids });
                  return Promise.resolve({
                    data: rows.filter((row) => ids.includes(row.id)),
                    error: null,
                  });
                },
              }),
            }),
          }
        : table === 'contacts'
          ? {
              select: () => ({
                eq: (first: string, accountId: unknown) => ({
                  eq: (second: string, id: unknown) => ({
                    maybeSingle: () => {
                      contactReads.push({ [first]: accountId, [second]: id });
                      return Promise.resolve({
                        data: contact,
                        error: contactError,
                      });
                    },
                  }),
                }),
              }),
            }
          : table === 'showcase_settings'
            ? {
                select: () => ({
                  eq: () => ({ maybeSingle: () => Promise.resolve(settings) }),
                }),
              }
            : {
                insert: (row: Record<string, unknown>) => {
                  inserts.push(row);
                  return {
                    select: () => ({
                      single: () =>
                        Promise.resolve(
                          insertError
                            ? { data: null, error: insertError }
                            : { data: { id: 'share-1' }, error: null }
                        ),
                    }),
                  };
                },
              },
  },
};

vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: { adminAction: {} },
  checkRateLimit: async () => ({ success: !limited }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
}));

vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountShowcaseBase: async () => 'https://acme.convoreal.com/',
}));

const { POST } = await import('./route');

function request(body?: unknown) {
  return new Request('http://localhost/api/copilot/live/share-links', {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
  inserts = [];
  reads = [];
  insertError = null;
  limited = false;
  refused = false;
  settings = { data: null, error: null };
  roleAsked = null;
  contact = {
    id: CONTACT,
    name: 'Mrs Divya Herle',
    phone: '+91 90000 00001',
    classification: 'Buyer',
    do_not_contact: false,
  };
  contactError = null;
  contactReads = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/copilot/live/share-links', () => {
  it('[CPL-037] links each listing that is on the showcase, in the order asked, on one recorded share', async () => {
    const res = await POST(
      request({
        title: 'Commercial properties in ₹5 Cr – ₹10 Cr range',
        ids: [A, B, SOLD, DRAFT],
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: {
        shareId: 'share-1',
        allUrl: 'https://acme.convoreal.com/?s=share-1',
        links: {
          [A]: 'https://acme.convoreal.com/?property_id=PROP-2053&s=share-1',
          [B]: 'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
        },
        listings: {
          [A]: {
            title: 'Commercial Building in Mangamapalya',
            facts: 'Confidential listing · Guide price ₹5 Cr – ₹5.5 Cr',
          },
          [B]: {
            title: 'BTM plot',
            facts: 'PROP-3011 · Available · ₹5.28 Cr · BTM 4th Stage',
          },
        },
        recipient: null,
        withheld: 0,
      },
    });
    expect(reads).toEqual([{ account: 'acc-1', ids: [A, B, SOLD, DRAFT] }]);
    expect(inserts).toEqual([
      {
        account_id: 'acc-1',
        user_id: 'user-1',
        pinned_ids: ['PROP-2053', 'PROP-3011'],
        label: 'Commercial properties in ₹5 Cr – ₹10 Cr range',
      },
    ]);
  });

  it('[CPL-037] hands out no link when the share cannot be recorded', async () => {
    insertError = { message: 'insert refused' };
    const res = await POST(request({ title: 'Plots', ids: [A, B] }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('https://');
  });

  it('[CPL-037] words prices in the currency of the account, and shares nothing when it cannot be read', async () => {
    settings = { data: { currency: 'USD' }, error: null };
    const res = await POST(request({ title: 'Plots', ids: [B] }));
    expect((await res.json()).data.listings[B].facts).toBe(
      'PROP-3011 · Available · $52,800,000 · BTM 4th Stage'
    );
    inserts = [];
    settings = { data: null, error: { message: 'read refused' } };
    expect((await POST(request({ title: 'Plots', ids: [B] }))).status).toBe(
      500
    );
    expect(inserts).toEqual([]);
  });

  it('[CPL-037] refuses a member who may not make changes before reading anything', async () => {
    refused = true;
    const res = await POST(request({ title: 'Plots', ids: [A, B] }));
    expect(res.status).toBe(403);
    expect(roleAsked).toBe('agent');
    expect(reads).toEqual([]);
    expect(inserts).toEqual([]);
  });

  it('[CPL-037] records nothing when no listing asked for is on the showcase', async () => {
    const res = await POST(request({ title: 'Sold ones', ids: [SOLD, DRAFT] }));
    expect(await res.json()).toEqual({
      data: {
        shareId: null,
        allUrl: null,
        links: {},
        listings: {},
        recipient: null,
        withheld: 0,
      },
    });
    expect(inserts).toEqual([]);
  });

  it('[CPL-037] gives one listing its link and no page for all', async () => {
    const res = await POST(request({ title: 'One', ids: [A] }));
    const body = await res.json();
    expect(body.data.allUrl).toBeNull();
    expect(Object.keys(body.data.links)).toEqual([A]);
  });

  it('[CPL-037] refuses a request that names no listing, and one over the limit', async () => {
    expect((await POST(request({ title: 'x', ids: ['PROP-1'] }))).status).toBe(
      400
    );
    expect((await POST(request())).status).toBe(400);
    limited = true;
    expect((await POST(request({ ids: [A] }))).status).toBe(429);
    expect(reads).toEqual([]);
    expect(inserts).toEqual([]);
  });
});

describe('[CPL-039] a share made for one contact', () => {
  it('[CPL-039] tags every link with the contact and records who it was for', async () => {
    const res = await POST(
      request({ title: 'Plots', ids: [A, B], contactId: CONTACT })
    );
    const { data } = await res.json();
    expect(contactReads).toEqual([{ account_id: 'acc-1', id: CONTACT }]);
    expect(data.links[A]).toBe(
      `https://acme.convoreal.com/?property_id=PROP-2053&s=share-1&v=${CONTACT}`
    );
    expect(data.allUrl).toBe(
      `https://acme.convoreal.com/?s=share-1&v=${CONTACT}`
    );
    expect(data.recipient).toEqual({
      id: CONTACT,
      name: 'Divya',
      phone: '919000000001',
    });
    expect(inserts).toEqual([
      expect.objectContaining({ contact_id: CONTACT, account_id: 'acc-1' }),
    ]);
  });

  it('[CPL-039] greets a contact saved under their number by no name', async () => {
    contact = { ...contact, name: '+91 90000 00001' };
    const res = await POST(
      request({ title: 'Plots', ids: [A], contactId: CONTACT })
    );
    expect((await res.json()).data.recipient.name).toBe('');
  });

  it('[CPL-039] refuses a contact who is not in the account, marked Do not contact, or malformed, and records nothing', async () => {
    const ask = (contactId: unknown) =>
      POST(request({ title: 'Plots', ids: [A], contactId }));
    contact = { ...contact, do_not_contact: true };
    expect((await ask(CONTACT)).status).toBe(409);
    contact = null;
    expect((await ask(CONTACT)).status).toBe(404);
    contactError = { message: 'read refused' };
    expect((await ask(CONTACT)).status).toBe(500);
    expect((await ask('someone')).status).toBe(400);
    expect(inserts).toEqual([]);
    expect(reads).toEqual([]);
  });

  it('[CPL-039] leaves buyers-only listings out of a share to an agent, and shares them with a buyer', async () => {
    const ask = async (ids: string[]) =>
      (
        await (
          await POST(request({ title: 'Mixed', ids, contactId: CONTACT }))
        ).json()
      ).data;
    expect(Object.keys((await ask([B, BUYERS_ONLY])).links)).toEqual([
      B,
      BUYERS_ONLY,
    ]);
    contact = { ...contact, classification: 'Agent' };
    const mixed = await ask([B, BUYERS_ONLY]);
    expect(Object.keys(mixed.links)).toEqual([B]);
    expect(mixed.withheld).toBe(1);
    inserts = [];
    const none = await ask([BUYERS_ONLY]);
    expect(none).toMatchObject({ shareId: null, links: {}, withheld: 1 });
    expect(inserts).toEqual([]);
  });
});
