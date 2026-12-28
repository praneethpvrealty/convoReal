import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const store: Record<string, Record<string, unknown>[]> = {};

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'acc-1', userId: 'u1' }),
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      const builder = memorySupabase(store).from(table);
      return {
        ...builder,
        update: () => {
          throw new Error('orders are written by the server');
        },
      };
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(store),
}));
const creditPurchase = vi.hoisted(() =>
  vi.fn(async () => ({ credited: true, credits: 500 }))
);
vi.mock('@/lib/credits/grant', () => ({ creditPurchase }));

const { POST } = await import('./route');

const verify = () =>
  POST(
    new Request('http://localhost/api/billing/credits/verify-razorpay', {
      method: 'POST',
      body: JSON.stringify({ orderId: 'order_1' }),
    })
  );

beforeEach(() => {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ items: [{ id: 'pay_1', status: 'captured' }] })
    )
  );
  store.razorpay_orders = [
    {
      id: 'row-1',
      account_id: 'acc-1',
      order_id: 'order_1',
      package_key: 'small',
      currency: 'INR',
      status: 'created',
    },
  ];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('[BIL-010] Verify Payments', () => {
  it('adds the credits and has the server mark the order paid', async () => {
    expect(await (await verify()).json()).toMatchObject({
      success: true,
      credits: 500,
    });
    expect(store.razorpay_orders[0]).toMatchObject({
      status: 'paid',
      payment_id: 'pay_1',
    });
  });

  it("does not find another workspace's order", async () => {
    store.razorpay_orders[0].account_id = 'acc-2';

    expect((await verify()).status).toBe(404);
    expect(store.razorpay_orders[0].status).toBe('created');
  });
});
