import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  property: {} as Record<string, unknown>,
  bids: [] as Record<string, unknown>[],
  notify: vi.fn(),
}));

function from(table: string) {
  let inserted: Row | null = null;
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    limit: () => query,
    insert: (row: Row) => {
      inserted = { id: 'bid-1', ...row };
      h.bids.push(inserted);
      return query;
    },
    maybeSingle: async () => ({
      data:
        table === 'properties'
          ? h.property
          : table === 'den_match_unlocks'
            ? { id: 'unlock-1' }
            : null,
      error: null,
    }),
    single: async () => ({ data: inserted, error: null }),
  };
  return query;
}

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    account: { name: 'Invented Buyers' },
    supabase: { from },
  }),
}));
vi.mock('@/lib/den/auth', () => ({ denAdmin: () => ({ from }) }));
vi.mock('@/lib/den/bids', () => ({
  appendBidEvent: vi.fn(),
  bidExpiryIso: () => '2027-01-08T00:00:00.000Z',
  notifyOwnerOfBid: h.notify,
}));

import { POST } from './route';

const place = () =>
  POST({
    json: async () => ({ property_id: 'p-1', amount: 5000000 }),
  } as NextRequest);

beforeEach(() => {
  h.bids = [];
  h.notify.mockResolvedValue(true);
  h.property = {
    id: 'p-1',
    account_id: 'owner-acc',
    title: 'Invented Villa',
    status: 'Available',
    listing_type: 'Sale',
    deal_mode: 'soft',
    is_published: true,
    min_bid: null,
    owner_contact_id: 'owner-1',
  };
});

describe('[RDR-007] placing an offer', () => {
  it.each(['Available', 'Under Contract'])(
    'goes to the owner while the property is %s',
    async (status) => {
      h.property.status = status;
      expect((await place()).status).toBe(201);
      expect(h.bids).toHaveLength(1);
      expect(h.notify).toHaveBeenCalledTimes(1);
    }
  );

  it.each(['Sold', 'Off Market', 'Archived', 'Rejected'])(
    'is refused once the property is %s',
    async (status) => {
      h.property.status = status;
      expect((await place()).status).toBe(409);
      expect(h.bids).toHaveLength(0);
      expect(h.notify).not.toHaveBeenCalled();
    }
  );
});
