import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const store: Record<string, Record<string, unknown>[]> = {};
let paymentsDown = false;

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
  supabaseAdmin: () => {
    const db = memorySupabase(store);
    return {
      ...db,
      from: (table: string) =>
        table === 'billing_payments' && paymentsDown
          ? { upsert: async () => ({ error: { message: 'connection lost' } }) }
          : db.from(table),
    };
  },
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
      Response.json({
        items: [
          { id: 'pay_0', status: 'failed', amount: 49900 },
          {
            id: 'pay_1',
            order_id: 'order_1',
            status: 'captured',
            amount: 49900,
            currency: 'INR',
            created_at: 1_798_000_000,
          },
        ],
      })
    )
  );
  paymentsDown = false;
  store.billing_payments = [];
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

describe('[BIL-012] what Razorpay says was paid, confirmed by Verify Payments', () => {
  it('is saved once, whichever of it and the webhook comes first', async () => {
    await verify();
    await verify();
    expect(store.billing_payments).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        kind: 'credit_topup',
        gateway: 'razorpay',
        payment_id: 'pay_1',
        order_id: 'order_1',
        amount: 49900,
        currency: 'INR',
        paid_at: new Date(1_798_000_000_000).toISOString(),
      }),
    ]);
  });

  it('never tells a buyer whose credits were added that it failed', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    paymentsDown = true;
    expect(await (await verify()).json()).toMatchObject({ success: true });
    expect(store.razorpay_orders[0].status).toBe('paid');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
