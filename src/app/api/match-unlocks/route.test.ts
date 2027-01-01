import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  broken: new Set<string>(),
  burn: vi.fn(),
  refund: vi.fn(),
  requireRole: vi.fn(),
}));

function from(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let inserted: Row | null = null;
  const run = () => {
    if (h.broken.has(table)) {
      return { data: null, error: { message: `${table} is down` } };
    }
    if (inserted) {
      (h.tables[table] ??= []).push(inserted);
      return { data: [inserted], error: null };
    }
    const rows = (h.tables[table] ?? []).filter((row) =>
      filters.every((keep) => keep(row))
    );
    return { data: rows, error: null };
  };
  const first = async () => {
    const { data, error } = run();
    return { data: data?.[0] ?? null, error };
  };
  const query = {
    select: () => query,
    limit: () => query,
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return query;
    },
    insert: (row: Row) => {
      inserted = { id: 'unlock-new', ...row };
      return query;
    },
    maybeSingle: first,
    single: first,
    then: (resolve: (value: ReturnType<typeof run>) => unknown) =>
      Promise.resolve(run()).then(resolve),
  };
  return query;
}

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  requireRole: h.requireRole,
}));
vi.mock('@/lib/den/auth', () => ({ denAdmin: () => ({ from }) }));
vi.mock('@/lib/credits/burn', () => ({
  burnCredits: h.burn,
  refundCredits: h.refund,
}));

import { GET, POST } from './route';

const LISTING = {
  id: 'p-1',
  account_id: 'owner-acc',
  title: 'Invented Lake View Villa',
  location: '12 Invented Street',
  type: 'Villa',
  listing_type: 'Sale',
  status: 'Available',
  deal_mode: 'soft',
  is_published: true,
  owner_contact_id: 'owner-1',
};
const SECRETS = [
  'Invented Lake View Villa',
  '12 Invented Street',
  'Invented Owner',
  '+910000000009',
  'Invented Agency',
];
const CLOSED = [
  ['Sold', 'Sold'],
  ['Off Market', 'Off market'],
  ['Archived', 'No longer listed'],
  ['Rejected', 'No longer listed'],
];

const listing = (change: Row) => Object.assign(h.tables.properties[0], change);
const unlocked = () =>
  h.tables.den_match_unlocks.push({
    id: 'unlock-1',
    account_id: 'acc-1',
    property_id: 'p-1',
    credits_burned: 50,
  });
const offer = (change: Row = {}) =>
  (h.tables.property_bids = [
    {
      id: 'bid-1',
      bidder_account_id: 'acc-1',
      property_id: 'p-1',
      status: 'accepted',
      ...change,
    },
  ]);

async function open() {
  const url = new URL('http://test/api/match-unlocks?property_id=p-1');
  const res = await GET({ nextUrl: url } as NextRequest);
  return { status: res.status, body: await res.json() };
}
async function unlock(body: Row = {}) {
  const res = await POST({
    json: async () => ({ property_id: 'p-1', ...body }),
  } as NextRequest);
  return { status: res.status, body: await res.json() };
}
const expectOpen = (body: Row) => {
  expect(body).toMatchObject({
    unlocked: true,
    property: { title: 'Invented Lake View Villa' },
    owner: { name: 'Invented Owner', phone: '+910000000009' },
    managing_agency: 'Invented Agency',
  });
  expect(body).not.toHaveProperty('unavailable');
};
const expectClosed = (body: Row, label: string) => {
  expect(body).toMatchObject({ unlocked: true, unavailable: label });
  for (const secret of SECRETS) {
    expect(JSON.stringify(body)).not.toContain(secret);
  }
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  h.broken.clear();
  h.tables = {
    properties: [{ ...LISTING }],
    contacts: [
      { id: 'owner-1', name: 'Invented Owner', phone: '+910000000009' },
    ],
    accounts: [{ id: 'owner-acc', name: 'Invented Agency' }],
    den_match_unlocks: [],
    match_events: [],
    property_bids: [],
  };
  h.requireRole.mockResolvedValue({
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: { from },
  });
  h.burn.mockResolvedValue({ success: true, balanceAfter: 50, deficit: 0 });
});

describe('[RDR-007] opening a property the workspace has unlocked', () => {
  beforeEach(() => {
    unlocked();
  });

  it.each(['Available', 'Under Contract', 'Pending Review', null])(
    'shows everything while its status is %s',
    async (status) => {
      listing({ status });
      expectOpen((await open()).body);
    }
  );

  it('shows everything while it is unpublished, as a listing hidden by staff is', async () => {
    listing({ is_published: false });
    expectOpen((await open()).body);
    expectOpen((await unlock()).body);
    expect(h.burn).not.toHaveBeenCalled();
  });

  it('shows everything after the owner switches Deal Mode off', async () => {
    listing({ deal_mode: 'off' });
    expectOpen((await open()).body);
  });

  it.each(CLOSED)('shows nothing once it is %s', async (status, label) => {
    listing({ status });
    expectClosed((await open()).body, label);
  });

  it('calls a let property rented', async () => {
    listing({ status: 'Sold', listing_type: 'Rent' });
    expectClosed((await open()).body, 'Rented');
  });

  it('opens again without a charge when the property comes back', async () => {
    listing({ status: 'Off Market' });
    expectClosed((await open()).body, 'Off market');
    listing({ status: 'Available' });
    expectOpen((await open()).body);
    expect(h.burn).not.toHaveBeenCalled();
  });

  it('charges nothing and shows nothing when it is unlocked again after the sale', async () => {
    listing({ status: 'Sold' });
    const { status, body } = await unlock();
    expect(status).toBe(200);
    expectClosed(body, 'Sold');
    expect(h.burn).not.toHaveBeenCalled();
  });

  it.each(CLOSED)(
    'stays open once it is %s for the workspace whose offer was accepted',
    async (status) => {
      offer();
      listing({ status });
      expectOpen((await open()).body);
    }
  );

  it.each(['pending', 'countered', 'rejected', 'withdrawn', 'expired'])(
    'does not stay open after the sale for an offer that is %s',
    async (status) => {
      offer({ status });
      listing({ status: 'Sold' });
      expectClosed((await open()).body, 'Sold');
    }
  );

  it.each([
    ['another workspace', { bidder_account_id: 'acc-2' }],
    ['another property', { property_id: 'p-2' }],
  ])(
    'does not stay open for an accepted offer of %s',
    async (_whose, change) => {
      offer(change);
      listing({ status: 'Sold' });
      expectClosed((await open()).body, 'Sold');
    }
  );

  it('neither shows nor closes a sold property when its offers cannot be read', async () => {
    listing({ status: 'Sold' });
    h.broken.add('property_bids');
    const { status, body } = await open();
    expect(status).toBe(500);
    expect(body).toEqual({ error: 'Internal server error' });
  });
});

describe('[RDR-007] unlocking a property', () => {
  it.each([
    [50, 79],
    [75, 80],
  ])(
    'charges %i credits at a %i%% match and shows everything',
    async (cost, score) => {
      h.tables.match_events = [
        {
          id: 'event-1',
          account_id: 'acc-1',
          property_id: 'p-1',
          matches: [{ score }],
        },
      ];
      const { status, body } = await unlock({ match_event_id: 'event-1' });
      expect(status).toBe(200);
      expectOpen(body);
      expect(h.burn).toHaveBeenCalledWith(
        'acc-1',
        'match_unlock',
        cost,
        expect.anything()
      );
      expect(h.tables.den_match_unlocks).toHaveLength(1);
    }
  );

  it.each(CLOSED)('is refused before any charge once it is %s', async (s) => {
    listing({ status: s });
    const { status, body } = await unlock();
    expect(status).toBe(409);
    expect(body.error).toContain('No credits were used');
    expect(h.burn).not.toHaveBeenCalled();
    expect(h.tables.den_match_unlocks).toHaveLength(0);
  });

  it.each([{ is_published: false }, { deal_mode: 'off' }])(
    'is refused before any charge when the listing has %o',
    async (change) => {
      listing(change);
      expect((await unlock()).status).toBe(409);
      expect(h.burn).not.toHaveBeenCalled();
    }
  );

  it('charges nothing when earlier unlocks cannot be read', async () => {
    h.broken.add('den_match_unlocks');
    expect((await unlock()).status).toBe(500);
    expect(h.burn).not.toHaveBeenCalled();
  });
});
