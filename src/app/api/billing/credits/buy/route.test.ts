import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  saveFails: false,
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'u1',
    supabase: {
      from: () => {
        throw new Error('orders are written by the server');
      },
    },
  }),
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.store);
    return {
      ...db,
      from: (table: string) =>
        state.saveFails
          ? { insert: async () => ({ error: { message: 'down' } }) }
          : db.from(table),
    };
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: {},
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: vi.fn(),
}));
vi.mock('@/lib/credits/currency', () => ({
  getOrDetectBillingGateway: async () => ({
    currency: 'INR',
    gateway: 'razorpay',
  }),
}));
vi.mock('@/lib/credits/grant', () => ({
  getPackagePrice: async () => ({
    pkg: { key: 'small', name: 'Small', credits: 500 },
    price: { amount_minor: 49900 },
  }),
}));
vi.mock('@/lib/marketplace/razorpay', () => ({
  createRazorpayOrder: async () => ({
    id: 'order_1',
    amount: 49900,
    currency: 'INR',
    keyId: 'rzp_test',
  }),
}));

const { POST } = await import('./route');

const buy = () =>
  POST(
    new Request('http://localhost/api/billing/credits/buy', {
      method: 'POST',
      body: JSON.stringify({ packageKey: 'small' }),
    })
  );

beforeEach(() => {
  state.store = { razorpay_orders: [] };
  state.saveFails = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('[BIL-010] starting a credit top-up', () => {
  it('saves what is being bought before the buyer can pay', async () => {
    const res = await buy();

    expect(await res.json()).toMatchObject({ orderId: 'order_1' });
    expect(state.store.razorpay_orders).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        order_id: 'order_1',
        package_key: 'small',
        status: 'created',
      }),
    ]);
  });

  it('offers no payment when the order could not be saved', async () => {
    state.saveFails = true;
    const res = await buy();

    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty('orderId');
  });
});
