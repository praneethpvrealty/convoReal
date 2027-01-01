import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  caller: { role: 'agent', readOnly: false },
  tables: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as string[],
  burn: vi.fn(),
  refund: vi.fn(),
  notify: vi.fn(),
}));

function from(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let inserted: Row | null = null;
  let patch: Row | null = null;
  const run = () => {
    const rows = (h.tables[table] ??= []);
    if (inserted) {
      h.writes.push(`insert ${table}`);
      rows.push(inserted);
      return { data: [inserted], error: null };
    }
    const matched = rows.filter((row) => filters.every((keep) => keep(row)));
    if (patch) {
      h.writes.push(`update ${table}`);
      for (const row of matched) Object.assign(row, patch);
    }
    return { data: matched, error: null };
  };
  const first = async () => {
    const { data, error } = run();
    return { data: data[0] ?? null, error };
  };
  const query = {
    select: () => query,
    order: () => query,
    limit: () => query,
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return query;
    },
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
      return query;
    },
    insert: (row: Row) => {
      inserted = { id: `${table}-new`, status: 'proposed', ...row };
      return query;
    },
    update: (change: Row) => {
      patch = change;
      return query;
    },
    maybeSingle: first,
    single: first,
    then: (resolve: (value: ReturnType<typeof run>) => unknown) =>
      Promise.resolve(run()).then(resolve),
  };
  return query;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }),
    },
    from: (table: string) => {
      if (table !== 'profiles') return from(table);
      const profile = {
        select: () => profile,
        eq: () => profile,
        maybeSingle: async () => ({
          data: {
            id: 'profile-1',
            account_id: 'buyer-acc',
            account_role: h.caller.role,
            org_role: 'org_agent',
            team_id: null,
            is_read_only: h.caller.readOnly,
            active_ui_language: 'en',
            account: {
              id: 'buyer-acc',
              name: 'Invented Buyers',
              status: 'active',
              default_language: 'en',
            },
          },
          error: null,
        }),
      };
      return profile;
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from }) }));
vi.mock('@/lib/credits/burn', () => ({
  burnCredits: h.burn,
  refundCredits: h.refund,
}));
vi.mock('@/lib/den/notify', () => ({
  sendDenNotification: h.notify,
  sendDenNotificationResult: h.notify,
}));

import * as unlocks from '@/app/api/match-unlocks/route';
import * as bids from '@/app/api/bids/route';
import * as withdraw from '@/app/api/bids/[id]/withdraw/route';
import * as acceptCounter from '@/app/api/bids/[id]/accept-counter/route';
import * as dealRooms from '@/app/api/deal-rooms/route';
import * as tokenSafe from '@/app/api/deal-rooms/[id]/token-safe/route';

const post = (body: Row = {}) => ({ json: async () => body }) as NextRequest;
const get = (query: string) =>
  ({ nextUrl: new URL(`http://test/?${query}`) }) as NextRequest;
const on = (id: string) => ({ params: Promise.resolve({ id }) });

const bid = (change: Row) => ({
  id: 'bid-1',
  property_id: 'p-1',
  owner_account_id: 'owner-acc',
  bidder_account_id: 'buyer-acc',
  amount: 5000000,
  counter_amount: null,
  ...change,
});
const unlockRow = {
  id: 'unlock-1',
  account_id: 'buyer-acc',
  property_id: 'p-1',
};
const room = {
  id: 'room-1',
  bid_id: 'bid-1',
  bidder_account_id: 'buyer-acc',
};

const ACTIONS = [
  {
    name: 'unlocking an owner',
    seed: {},
    run: () => unlocks.POST(post({ property_id: 'p-1' })),
    status: 200,
    saved: () => expect(h.tables.den_match_unlocks).toHaveLength(1),
  },
  {
    name: 'placing an offer',
    seed: { den_match_unlocks: [unlockRow] },
    run: () => bids.POST(post({ property_id: 'p-1', amount: 5000000 })),
    status: 201,
    saved: () => expect(h.tables.property_bids).toHaveLength(1),
  },
  {
    name: 'withdrawing an offer',
    seed: { property_bids: [bid({ status: 'pending' })] },
    run: () => withdraw.POST(post(), on('bid-1')),
    status: 200,
    saved: () => expect(h.tables.property_bids[0].status).toBe('withdrawn'),
  },
  {
    name: 'accepting a counter-offer',
    seed: {
      property_bids: [bid({ status: 'countered', counter_amount: 5500000 })],
    },
    run: () => acceptCounter.POST(post(), on('bid-1')),
    status: 200,
    saved: () => {
      expect(h.tables.property_bids[0]).toMatchObject({
        status: 'accepted',
        amount: 5500000,
      });
      expect(h.tables.deal_rooms).toHaveLength(1);
    },
  },
  {
    name: 'proposing a Token Safe',
    seed: { deal_rooms: [room] },
    run: () =>
      tokenSafe.POST(post({ action: 'propose', amount: 200000 }), on('room-1')),
    status: 200,
    saved: () => expect(h.tables.token_escrows).toHaveLength(1),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  h.caller = { role: 'agent', readOnly: false };
  h.writes = [];
  h.burn.mockResolvedValue({ success: true, balanceAfter: 50, deficit: 0 });
  h.notify.mockResolvedValue(true);
  h.tables = {
    properties: [
      {
        id: 'p-1',
        account_id: 'owner-acc',
        title: 'Invented Lake View Villa',
        listing_type: 'Sale',
        status: 'Available',
        deal_mode: 'soft',
        is_published: true,
        min_bid: null,
        owner_contact_id: 'owner-1',
      },
    ],
    contacts: [
      { id: 'owner-1', name: 'Invented Owner', phone: '+910000000009' },
    ],
    accounts: [{ id: 'owner-acc', name: 'Invented Agency' }],
  };
});

describe.each(ACTIONS)(
  '[ACC-048] $name',
  ({ seed, run, status, saved, name }) => {
    beforeEach(() => {
      Object.assign(h.tables, structuredClone(seed));
    });

    it.each([
      ['a read-only agent', { role: 'agent', readOnly: true }],
      ['a read-only admin', { role: 'admin', readOnly: true }],
      ['a viewer', { role: 'viewer', readOnly: true }],
    ])('refuses %s and changes nothing', async (_who, caller) => {
      h.caller = caller;
      const before = structuredClone(h.tables);
      const res = await run();
      expect(res.status).toBe(403);
      expect(h.burn).not.toHaveBeenCalled();
      expect(h.notify).not.toHaveBeenCalled();
      expect(h.writes).toEqual([]);
      expect(h.tables).toEqual(before);
    });

    it('works for an ordinary agent', async () => {
      const res = await run();
      expect(res.status).toBe(status);
      saved();
      expect(h.burn).toHaveBeenCalledTimes(
        name === 'unlocking an owner' ? 1 : 0
      );
    });
  }
);

describe('[ACC-048] what a read-only member can still open', () => {
  beforeEach(() => {
    h.caller = { role: 'agent', readOnly: true };
    Object.assign(
      h.tables,
      structuredClone({
        den_match_unlocks: [unlockRow],
        property_bids: [bid({ status: 'accepted' })],
        deal_rooms: [room],
      })
    );
  });

  it('shows a property the team has unlocked', async () => {
    const res = await unlocks.GET(get('property_id=p-1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      unlocked: true,
      owner: { name: 'Invented Owner' },
    });
  });

  it("shows the team's offers", async () => {
    const res = await bids.GET(get('property_id=p-1'));
    expect(res.status).toBe(200);
    expect((await res.json()).bids).toHaveLength(1);
  });

  it('shows the deal room', async () => {
    const res = await dealRooms.GET(get('bid_id=bid-1'));
    expect(res.status).toBe(200);
    expect((await res.json()).room).toMatchObject({ id: 'room-1' });
  });
});
