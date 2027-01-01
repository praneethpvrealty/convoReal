import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const store: Record<string, Record<string, unknown>[]> = {};

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => ({ userId: 'boss' }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(store),
}));
vi.mock('@/lib/credits/grant', () => ({
  creditPurchase: async () => ({ credited: true, credits: 500 }),
}));

const { POST } = await import('./route');

const grant = () =>
  POST(
    new Request('http://localhost/api/admin/credits/manual-grant', {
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
  for (const level of ['log', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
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
  vi.restoreAllMocks();
});

describe('[BIL-012] a top-up a platform admin grants by hand', () => {
  it('saves what Razorpay says was paid, for the workspace that ordered', async () => {
    expect(await (await grant()).json()).toEqual({
      success: true,
      message: 'Successfully granted 500 credits',
      credits: 500,
      paymentSaved: true,
    });
    expect(store.billing_payments).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        kind: 'credit_topup',
        payment_id: 'pay_1',
        order_id: 'order_1',
        amount: 49900,
        currency: 'INR',
      }),
    ]);
  });
});
