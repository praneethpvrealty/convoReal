import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  rpcs: [] as string[],
}));

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => ({ accountId: 'acct-1', userId: 'user-1' }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    ...memorySupabase(state.store),
    rpc: async (name: string) => {
      state.rpcs.push(name);
      return { data: null, error: null };
    },
  }),
}));

vi.mock('@/lib/marketplace/razorpay', () => ({
  createRazorpayOrder: async (order: {
    amountCents: number;
    currency: string;
  }) => ({
    id: 'order_1',
    amount: order.amountCents,
    currency: order.currency,
    keyId: 'key',
  }),
}));

import { POST } from './route';

const checkout = () =>
  POST(new Request('http://test', { method: 'POST' }), {
    params: Promise.resolve({ id: 'item-1' }),
  });

beforeEach(() => {
  state.rpcs = [];
  state.store = {
    marketplace_items: [
      {
        id: 'item-1',
        name: 'Greeter',
        published: true,
        price_cents: 49900,
        currency: 'INR',
      },
    ],
    account_marketplace_items: [
      {
        id: 'row-1',
        account_id: 'acct-1',
        marketplace_item_id: 'item-1',
        status: 'provisioned',
        flow_id: null,
      },
    ],
  };
});

describe('[MKT-005] POST /api/marketplace/items/[id]/checkout', () => {
  it('opens an order without giving the workspace a copy', async () => {
    const res = await checkout();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      orderId: 'order_1',
      amount: 49900,
      currency: 'INR',
    });
    expect(state.rpcs).toEqual([]);
    expect(state.store.account_marketplace_items[0]).toMatchObject({
      razorpay_order_id: 'order_1',
      status: 'provisioned',
      flow_id: null,
    });
  });

  it('refuses a second purchase', async () => {
    state.store.account_marketplace_items[0].status = 'purchased';

    expect((await checkout()).status).toBe(409);
  });
});
