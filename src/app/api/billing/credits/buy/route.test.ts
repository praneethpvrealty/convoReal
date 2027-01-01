import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  saveFails: false,
  role: 'agent',
  billing: { currency: 'INR', gateway: 'razorpay' },
  startStripe: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'u1',
    role: state.role,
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
        state.saveFails && table === 'razorpay_orders'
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
  getOrDetectBillingGateway: async () => state.billing,
}));
vi.mock('@/lib/credits/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/credits/stripe')>()),
  createStripeCheckoutSession: state.startStripe,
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
  state.store = {
    razorpay_orders: [],
    billing_details: [{ id: 'bd-1', account_id: 'acc-1' }],
  };
  state.saveFails = false;
  state.role = 'agent';
  state.billing = { currency: 'INR', gateway: 'razorpay' };
  state.startStripe.mockReset().mockResolvedValue({
    sessionId: 'cs_1',
    checkoutUrl: 'https://checkout.stripe.test/cs_1',
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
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

  describe('through Stripe', () => {
    const configure = (key: string, webhookSecret: string) => {
      state.billing = { currency: 'USD', gateway: 'stripe' };
      vi.stubEnv('STRIPE_SECRET_KEY', key);
      vi.stubEnv('STRIPE_WEBHOOK_SECRET', webhookSecret);
    };

    it('opens the checkout when Stripe is set up', async () => {
      configure('sk_test', 'whsec_test');
      const res = await buy();

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        gateway: 'stripe',
        checkoutUrl: 'https://checkout.stripe.test/cs_1',
      });
    });

    it.each([
      ['its webhook secret', 'sk_test', ''],
      ['its key', '', 'whsec_test'],
      ['both', '', ''],
    ])('offers no payment without %s', async (_, key, webhookSecret) => {
      configure(key, webhookSecret);
      const res = await buy();

      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toMatch(/not yet available/);
      expect(body).not.toHaveProperty('checkoutUrl');
      expect(state.startStripe).not.toHaveBeenCalled();
    });
  });
});

describe('[BIL-013] starting a credit top-up without billing details', () => {
  const configure = (gateway: string) => {
    state.billing = { currency: gateway === 'stripe' ? 'USD' : 'INR', gateway };
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
  };
  beforeEach(() => {
    state.store.billing_details = [{ id: 'bd-2', account_id: 'acc-2' }];
  });

  it.each(['razorpay', 'stripe'])(
    'starts no %s payment and lets the owner add them',
    async (gateway) => {
      configure(gateway);
      state.role = 'owner';
      const res = await buy();

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: expect.stringContaining('Add your billing details'),
        code: 'BILLING_DETAILS_REQUIRED',
      });
      expect(state.store.razorpay_orders).toEqual([]);
      expect(state.startStripe).not.toHaveBeenCalled();
    }
  );

  it.each(['razorpay', 'stripe'])(
    'points anyone else to the owner for a %s payment',
    async (gateway) => {
      configure(gateway);
      const res = await buy();

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: expect.stringContaining('The workspace owner needs to add'),
      });
      expect(state.store.razorpay_orders).toEqual([]);
      expect(state.startStripe).not.toHaveBeenCalled();
    }
  );

  it('asks for none where Stripe cannot take the payment anyway', async () => {
    configure('stripe');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    expect((await buy()).status).toBe(503);
  });
});
