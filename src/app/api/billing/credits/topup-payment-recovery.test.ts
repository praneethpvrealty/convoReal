import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
type Step = 'payment' | 'order';

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  down: null as string | null,
}));

const DOWN = { data: null, error: { message: 'connection lost' } };

function database() {
  const db = memorySupabase(state.store, {
    purchase_credits_tx: (args) => {
      const ledger = state.store.credit_transactions;
      if (ledger.some((t) => t.gateway_order_id === args.p_gateway_order_id)) {
        return [{ balance_after: 0, success: false }];
      }
      ledger.push({
        account_id: args.p_account_id,
        amount: args.p_amount,
        gateway_order_id: args.p_gateway_order_id,
      });
      return [{ balance_after: 0, success: true }];
    },
  });
  const failed = { eq: () => failed, select: async () => DOWN };
  return {
    rpc: async (name: string, args: Row) =>
      name === 'save_billing_payment' && state.down === 'payment'
        ? DOWN
        : db.rpc(name, args),
    from: (table: string) => {
      const builder = db.from(table);
      return table === 'razorpay_orders' && state.down === 'order'
        ? { ...builder, update: () => failed }
        : builder;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => database() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => database(),
}));
vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: async () => ({ accountId: 'acc-1', userId: 'u1' }),
}));
vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => ({ userId: 'boss' }),
}));
vi.mock('@/lib/credits/notify', () => ({ notifyManagerCreditsAdded: vi.fn() }));
const notify = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));

const { POST: verifyRoute } = await import('./verify-razorpay/route');
const { GET: pendingRoute } = await import('./pending-razorpay/route');
const { POST: grantRoute } =
  await import('@/app/api/admin/credits/manual-grant/route');
const { POST: webhookRoute } =
  await import('@/app/api/billing/razorpay-webhook/route');

const payment = {
  id: 'pay_1',
  order_id: 'order_1',
  status: 'captured',
  amount: 49900,
  currency: 'INR',
  created_at: 1_798_000_000,
};

const forOrder = (body = JSON.stringify({ orderId: 'order_1' })) =>
  new Request('http://localhost/', { method: 'POST', body });
const verify = async () => (await verifyRoute(forOrder())).json();
const grant = async () => (await grantRoute(forOrder())).json();
const pending = async () =>
  (await (await pendingRoute()).json()).orders.map((o: Row) => o.order_id);
const webhook = () => {
  const body = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: payment } },
  });
  return webhookRoute(
    new Request('http://localhost/', {
      method: 'POST',
      headers: {
        'x-razorpay-signature': crypto
          .createHmac('sha256', 'whsec_test')
          .update(body)
          .digest('hex'),
      },
      body,
    }) as never
  );
};

const credited = () => state.store.credit_transactions.map((t) => t.amount);
const order = () => state.store.razorpay_orders[0];
const notices = () =>
  notify.mock.calls.map((call) => (call as unknown[])[0] as Row);

const expectSettled = () => {
  expect(credited()).toEqual([500]);
  expect(state.store.billing_payments).toEqual([
    expect.objectContaining({
      account_id: 'acc-1',
      kind: 'credit_topup',
      payment_id: 'pay_1',
      order_id: 'order_1',
      amount: 49900,
      currency: 'INR',
    }),
  ]);
  expect(order()).toMatchObject({ status: 'paid', payment_id: 'pay_1' });
};

beforeEach(() => {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'whsec_test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [payment] }))
  );
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  notify.mockClear();
  state.down = null;
  state.store = {
    razorpay_orders: [
      {
        id: 'row-1',
        account_id: 'acc-1',
        order_id: 'order_1',
        package_key: 'small',
        currency: 'INR',
        status: 'created',
        payment_id: null,
        created_at: new Date().toISOString(),
      },
    ],
    credit_packages: [{ key: 'small', name: 'Small', credits: 500 }],
    credit_wallets: [
      {
        account_id: 'acc-1',
        monthly_reset_at: new Date(Date.now() + 864e5).toISOString(),
      },
    ],
    credit_transactions: [],
    billing_payments: [],
    account_marketplace_items: [],
    profiles: [{ user_id: 'boss', account_id: 'b', role: 'super_admin' }],
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each<Step>(['payment', 'order'])(
  '[BIL-012] a top-up whose %s could not be saved',
  (step) => {
    it('still gives the buyer the credits, and stays open to verify again', async () => {
      state.down = step;
      expect(await verify()).toMatchObject({ success: true, credits: 500 });
      expect(order().status).toBe('created');
      expect(await pending()).toEqual(['order_1']);

      state.down = null;
      expect(await verify()).toMatchObject({ success: false, credits: 0 });
      expectSettled();
      expect(await pending()).toEqual([]);
    });

    it('tells the platform admins which order to grant again', async () => {
      state.down = step;
      await verify();
      expect(notices()).toEqual([
        expect.objectContaining({
          userId: 'boss',
          type: 'payment_record',
          body: expect.stringMatching(/order_1 to save payment pay_1/),
          channels: { inApp: true, whatsapp: false, push: true },
        }),
      ]);
    });

    it('can be finished by the manual grant after it left the pending list', async () => {
      state.down = step;
      await verify();
      order().created_at = '2026-01-01T00:00:00.000Z';
      expect(await pending()).toEqual([]);

      state.down = null;
      expect(await grant()).toMatchObject({
        success: false,
        credits: 0,
        paymentSaved: true,
      });
      expectSettled();
    });

    it('is finished by the webhook when that arrives later', async () => {
      state.down = step;
      await verify();
      state.down = null;
      expect((await webhook()).status).toBe(200);
      expectSettled();
    });

    it('says so to the admin granting it, who can run it again', async () => {
      state.down = step;
      expect(await grant()).toMatchObject({
        success: true,
        credits: 500,
        message: expect.stringContaining('run this again for the same order'),
        paymentSaved: false,
      });
      expect(order().status).toBe('created');

      state.down = null;
      expect(await grant()).toMatchObject({ paymentSaved: true });
      expectSettled();
    });

    it('can still be verified when Razorpay gave up sending it', async () => {
      state.down = step;
      expect((await webhook()).status).toBe(500);
      expect(await pending()).toEqual(['order_1']);

      state.down = null;
      await verify();
      expectSettled();
    });
  }
);

const ownRecord = {
  id: 'saved',
  account_id: 'acc-1',
  kind: 'credit_topup',
  gateway: 'razorpay',
  payment_id: 'pay_1',
  order_id: 'order_1',
  amount: 49900,
  currency: 'INR',
};

describe.each<[string, Row, string]>([
  ['for another workspace', { account_id: 'acc-2' }, 'workspace'],
  ['for another order', { order_id: 'order_2' }, 'order'],
  ['as a plan payment', { kind: 'subscription' }, 'kind'],
  ['with another amount', { amount: 100 }, 'amount'],
])(
  '[BIL-012] a top-up whose payment is already saved %s',
  (_, wrong, named) => {
    const first = { ...ownRecord, ...wrong };

    beforeEach(() => {
      state.store.billing_payments = [{ ...first }];
    });

    const expectOpen = () => {
      expect(credited()).toEqual([500]);
      expect(state.store.billing_payments).toEqual([first]);
      expect(order()).toMatchObject({ status: 'created', payment_id: null });
    };

    it('is credited but not marked paid by the webhook, which is not sent it again', async () => {
      expect((await webhook()).status).toBe(200);
      expectOpen();
      expect(notices()).toHaveLength(1);
    });

    it('is credited but not marked paid by Verify Payments, which alerts once', async () => {
      expect(await verify()).toMatchObject({ success: true, credits: 500 });
      expectOpen();
      expect(await pending()).toEqual(['order_1']);
      expect(notices()).toEqual([
        expect.objectContaining({
          userId: 'boss',
          type: 'payment_record',
          body: expect.stringMatching(
            new RegExp(`a different ${named}\\..*Order order_1 stays open`)
          ),
          channels: { inApp: true, whatsapp: false, push: true },
        }),
      ]);
    });

    it('is never reported as saved by the manual grant, however often it runs', async () => {
      expect(await grant()).toMatchObject({
        success: true,
        credits: 500,
        message: expect.stringContaining('correct that record'),
        paymentSaved: false,
      });
      expect(await grant()).toMatchObject({
        success: false,
        credits: 0,
        paymentSaved: false,
      });
      expectOpen();
    });

    it.each([
      ['the manual grant', grant],
      ['Verify Payments', verify],
      ['the webhook', webhook],
    ])(
      'is finished by %s once the record is corrected, with no second credit',
      async (__, finish) => {
        await webhook();
        await verify();
        expectOpen();

        state.store.billing_payments = [{ ...ownRecord }];
        await finish();
        expectSettled();
        expect(await pending()).toEqual([]);
      }
    );

    it('is finished the same way once the wrong record is removed', async () => {
      await verify();
      state.store.billing_payments = [];
      expect(await grant()).toMatchObject({ credits: 0, paymentSaved: true });
      expectSettled();
    });
  }
);

describe.each([
  ['comes without its id', { id: undefined }],
  ['names another order', { order_id: 'order_2' }],
])('[BIL-012] a top-up payment that %s', (_, odd) => {
  it.each([
    ['Verify Payments', verify],
    ['the manual grant', grant],
  ])('is not saved, nor its order marked paid, by %s', async (__, confirm) => {
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({ items: [{ ...payment, ...odd }] })
    );
    await confirm();
    expect(state.store.billing_payments).toEqual([]);
    expect(order().status).toBe('created');
  });
});
