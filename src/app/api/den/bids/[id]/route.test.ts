import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memorySupabase } from '@/test/memory-supabase';

const h = vi.hoisted(() => ({ db: null as unknown, send: vi.fn() }));

vi.mock('@/lib/den/auth', () => ({
  withDenAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (req: unknown, routeCtx: unknown) =>
      handler({ user: { id: 'owner-1' } }, req, routeCtx),
  denAdmin: () => h.db,
}));
vi.mock('@/lib/den/properties', () => ({
  loadOwnedProperty: async (_ctx: unknown, id: string) => ({
    id,
    title: 'Lake View Plot',
  }),
}));
vi.mock('@/lib/den/token-safe', () => ({ openDealRoom: vi.fn() }));
vi.mock('@/lib/notifications/quiet-hours', () => ({
  buyerAlertHold: async () => () => ({ isQuiet: false, deliverAt: null }),
}));
vi.mock('@/lib/den/notify', () => ({ sendDenNotificationResult: h.send }));

import { POST } from './route';

const answer = (action: string) =>
  POST(
    new Request('http://localhost/api/den/bids/bid-1', {
      method: 'POST',
      body: JSON.stringify({ action, amount: 100 }),
    }) as never,
    { params: Promise.resolve({ id: 'bid-1' }) } as never
  );

let tables: Record<string, Record<string, unknown>[]>;

beforeEach(() => {
  h.send.mockReset().mockResolvedValue({ sent: true, reachedMeta: true });
  tables = {
    property_bids: [
      {
        id: 'bid-1',
        property_id: 'p-1',
        owner_account_id: 'owner-acc',
        bidder_account_id: 'acc-1',
        bidder_contact_id: 'b-1',
        amount: 100,
        status: 'pending',
      },
    ],
    property_bid_events: [],
    properties: [{ id: 'p-1', moderation_hold_at: null }],
    accounts: [{ id: 'acc-1', name: 'Buyer Agency' }],
    contacts: [{ id: 'b-1', name: 'Buyer', phone: '+919999999999' }],
  };
  h.db = memorySupabase(tables) as unknown as SupabaseClient;
});

describe('[SAF-005] POST /api/den/bids/[id] on a hidden listing', () => {
  it.each([
    ['accept', 'accepted'],
    ['reject', 'rejected'],
    ['counter', 'countered'],
  ])(
    'records the %s but sends the buyer no message',
    async (action, status) => {
      tables.properties[0].moderation_hold_at = '2027-01-01T00:00:00.000Z';
      const response = await answer(action);
      expect(response.status).toBe(200);
      expect(tables.property_bids[0].status).toBe(status);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.send).not.toHaveBeenCalled();
    }
  );

  it('still tells the buyer when the listing is not hidden', async () => {
    await answer('accept');
    await vi.waitFor(() => expect(h.send).toHaveBeenCalledTimes(1));
    expect(h.send.mock.calls[0][1]).toMatchObject({
      contactId: 'b-1',
      text: expect.stringContaining('Lake View Plot'),
    });
  });
});
