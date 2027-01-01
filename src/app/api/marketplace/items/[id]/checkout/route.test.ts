import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  rpcs: [] as string[],
  role: 'agent',
  orders: 0,
  saveFails: false,
}));

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => ({
    accountId: 'acct-1',
    userId: 'user-1',
    role: state.role,
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    ...memorySupabase(state.store),
    from: (table: string) => {
      const query = memorySupabase(state.store).from(table);
      return state.saveFails && table === 'account_marketplace_items'
        ? {
            ...query,
            select: query.select.bind(query),
            update: () => ({
              eq: async () => ({ error: { message: 'down' } }),
            }),
          }
        : query;
    },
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
  }) => {
    state.orders += 1;
    return {
      id: 'order_1',
      amount: order.amountCents,
      currency: order.currency,
      keyId: 'key',
    };
  },
}));

import { POST } from './route';

const checkout = () =>
  POST(new Request('http://test', { method: 'POST' }), {
    params: Promise.resolve({ id: 'item-1' }),
  });

beforeEach(() => {
  state.rpcs = [];
  state.role = 'agent';
  state.orders = 0;
  state.saveFails = false;
  state.store = {
    billing_details: [{ id: 'bd-1', account_id: 'acct-1' }],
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
      amount: 58882,
      currency: 'INR',
    });
    expect(state.rpcs).toEqual([]);
    expect(state.store.account_marketplace_items[0]).toMatchObject({
      razorpay_order_id: 'order_1',
      status: 'provisioned',
      flow_id: null,
    });
  });

  it('offers no payment when the order could not be saved', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    state.saveFails = true;
    const res = await checkout();

    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty('orderId');
  });

  it('refuses a second purchase', async () => {
    state.store.account_marketplace_items[0].status = 'purchased';

    expect((await checkout()).status).toBe(409);
  });
});

describe('[BIL-014] the GST on a paid flow', () => {
  it('is added to a rupee price, charged and saved', async () => {
    expect(await (await checkout()).json()).toMatchObject({ amount: 58_882 });
    expect(state.store.account_marketplace_items[0]).toMatchObject({
      razorpay_order_id: 'order_1',
      taxable_amount: 49_900,
      gst_rate: 18,
      gst_amount: 8_982,
    });
  });

  it('is not added to a price in dollars', async () => {
    Object.assign(state.store.marketplace_items[0], {
      price_cents: 599,
      currency: 'USD',
    });
    expect(await (await checkout()).json()).toMatchObject({
      amount: 599,
      currency: 'USD',
    });
    expect(state.store.account_marketplace_items[0]).toMatchObject({
      taxable_amount: 599,
      gst_rate: 0,
      gst_amount: 0,
    });
  });
});

describe('[BIL-013] POST /api/marketplace/items/[id]/checkout without billing details', () => {
  it.each([
    ['owner', 'Add your billing details', 'BILLING_DETAILS_REQUIRED'],
    ['agent', 'The workspace owner needs to add', undefined],
  ])('opens no order and tells an %s what to do', async (role, text, code) => {
    state.role = role;
    state.store.billing_details = [{ id: 'bd-2', account_id: 'acct-2' }];
    const res = await checkout();

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain(text);
    expect(body.code).toBe(code);
    expect(state.orders).toBe(0);
    expect(state.store.account_marketplace_items[0]).not.toHaveProperty(
      'razorpay_order_id'
    );
  });
});
