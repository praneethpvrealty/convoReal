import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SOLD = '33333333-3333-4333-8333-333333333333';
const DRAFT = '44444444-4444-4444-8444-444444444444';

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
      data: { shareId: null, allUrl: null, links: {}, listings: {} },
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
