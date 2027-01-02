import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const store: Record<string, Row[]> = {};
let downTable: string | null = null;
let paymentsDown = false;
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(store, {
      purchase_credits_tx: (args) => {
        store.credit_transactions.push({
          account_id: args.p_account_id,
          type: 'purchase',
          amount: args.p_amount,
          payment_gateway: args.p_gateway,
          gateway_order_id: args.p_gateway_order_id,
          gateway_payment_id: args.p_gateway_payment_id,
        });
        return [{ balance_after: 0, success: true }];
      },
    });
    return {
      ...db,
      rpc: async (name: string, args: Row) =>
        paymentsDown
          ? { data: null, error: { message: 'connection lost' } }
          : db.rpc(name, args),
      from: (table: string) => {
        if (table !== downTable) return db.from(table);
        const down = { data: null, error: { message: 'connection lost' } };
        const failed = {
          select: () => failed,
          upsert: () => failed,
          eq: () => failed,
          maybeSingle: async () => down,
          then: (resolve: (value: typeof down) => unknown) => resolve(down),
        };
        return failed;
      },
    };
  },
}));
vi.mock('@/lib/credits/stripe', () => ({
  verifyStripeWebhookSignature: (body: string) => JSON.parse(body),
}));
const creditPurchase = vi.hoisted(() => vi.fn());
vi.mock('@/lib/credits/grant', () => ({ creditPurchase }));
vi.mock('@/lib/credits/notify', () => ({ notifyManagerCreditsAdded: vi.fn() }));
const notify = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));

const { POST } = await import('./route');
const { creditPurchase: realCreditPurchase } = await vi.importActual<
  typeof import('@/lib/credits/grant')
>('@/lib/credits/grant');

const AT = 1_798_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

const send = (type: string, object: Row, created = AT) =>
  POST(
    new Request('http://localhost/api/billing/credits/topup-webhook-stripe', {
      method: 'POST',
      body: JSON.stringify({ type, created, data: { object } }),
    }) as never
  );

const pay = (
  session: Row = {},
  type = 'checkout.session.completed',
  created = AT
) =>
  send(
    type,
    {
      id: 'cs_1',
      payment_intent: 'pi_1',
      payment_status: 'paid',
      amount_total: 1900,
      currency: 'usd',
      metadata: {
        type: 'credit_topup',
        account_id: 'acc-1',
        package_key: 'small',
      },
      ...session,
    },
    created
  );

const refund = (type: string, object: Row = {}, created = AT + 60) =>
  send(
    `refund.${type}`,
    {
      id: 're_1',
      object: 'refund',
      amount: 1900,
      currency: 'usd',
      payment_intent: 'pi_1',
      charge: 'ch_1',
      created: AT,
      status: 'succeeded',
      ...object,
    },
    created
  );

const notices = () =>
  notify.mock.calls.map(
    (call) =>
      (call as unknown[])[0] as {
        title: string;
        body: string;
        channels: Record<string, boolean>;
      }
  );

beforeEach(() => {
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
  downTable = null;
  paymentsDown = false;
  store.accounts = [{ id: 'acc-1', name: 'Acme Homes' }];
  store.profiles = [{ user_id: 'boss', account_id: 'b', role: 'super_admin' }];
  store.billing_payments = [];
  store.payment_refunds = [];
  store.credit_transactions = [];
  notify.mockClear();
  creditPurchase.mockReset();
  creditPurchase.mockResolvedValue({ credited: true, credits: 500 });
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[BIL-010] a credit top-up paid through Stripe', () => {
  it('acknowledges it once the credits are added', async () => {
    expect((await pay()).status).toBe(200);
  });

  it('answers 500 when they could not be added, so Stripe retries', async () => {
    creditPurchase.mockRejectedValue(new Error('down'));
    expect((await pay()).status).toBe(500);
    expect(store.billing_payments).toEqual([]);
  });

  it('settles a payment for a deleted workspace, naming it to refund', async () => {
    store.accounts = [];
    creditPurchase.mockRejectedValue(new Error('no workspace'));

    expect((await pay()).status).toBe(200);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain(
      'cs_1'
    );
  });
});

describe('[BIL-010] credits wait for the money', () => {
  const SUCCEEDED = 'checkout.session.async_payment_succeeded';
  const FAILED = 'checkout.session.async_payment_failed';
  const unpaid = { payment_status: 'unpaid' };
  const credited = () =>
    store.credit_transactions.map((t) => [t.gateway_order_id, t.amount]);

  beforeEach(() => {
    store.credit_packages = [{ key: 'small', name: 'Small', credits: 500 }];
    store.credit_wallets = [
      {
        account_id: 'acc-1',
        monthly_reset_at: new Date(Date.now() + 864e5).toISOString(),
      },
    ];
    creditPurchase.mockImplementation(realCreditPurchase);
  });

  it('adds them at checkout when it is already paid', async () => {
    expect((await pay()).status).toBe(200);
    expect(credited()).toEqual([['cs_1', 500]]);
  });

  it('adds none for a checkout that is not paid yet', async () => {
    expect((await pay(unpaid)).status).toBe(200);
    expect(credited()).toEqual([]);
    expect(creditPurchase).not.toHaveBeenCalled();
  });

  it('adds them when the payment succeeds later', async () => {
    await pay(unpaid);
    expect((await pay({}, SUCCEEDED, AT + 86_400)).status).toBe(200);
    expect(credited()).toEqual([['cs_1', 500]]);
  });

  it('adds none when the payment fails later', async () => {
    await pay(unpaid);
    expect((await pay(unpaid, FAILED, AT + 86_400)).status).toBe(200);
    expect(credited()).toEqual([]);
    expect(store.billing_payments).toEqual([]);
  });

  it.each([
    ['checkout that was paid', ['checkout.session.completed']],
    ['payment that succeeded later', [SUCCEEDED]],
    ['payment told both ways', ['checkout.session.completed', SUCCEEDED]],
  ])('adds them once for a %s, however often it is sent', async (_, types) => {
    for (const type of [...types, ...types]) {
      expect((await pay({}, type)).status).toBe(200);
    }
    expect(credited()).toEqual([['cs_1', 500]]);
    expect(store.billing_payments).toHaveLength(1);
  });

  it('adds none when the unpaid checkout is sent again after the money arrived', async () => {
    await pay({}, SUCCEEDED);
    expect((await pay(unpaid)).status).toBe(200);
    expect(credited()).toEqual([['cs_1', 500]]);
  });

  it('answers 500 for a later payment it could not credit, then credits the retry', async () => {
    await pay(unpaid);
    downTable = 'credit_packages';
    expect((await pay({}, SUCCEEDED)).status).toBe(500);
    expect(credited()).toEqual([]);

    downTable = null;
    expect((await pay({}, SUCCEEDED)).status).toBe(200);
    expect(credited()).toEqual([['cs_1', 500]]);
  });
});

describe('[BIL-012] what Stripe says was paid', () => {
  it.each([
    ['usd', 1900],
    ['aed', 6900],
  ])(
    'is saved in %s, once however often it is sent',
    async (currency, amount) => {
      await pay({ currency, amount_total: amount });
      await pay({ currency, amount_total: amount });
      expect(store.billing_payments).toEqual([
        expect.objectContaining({
          account_id: 'acc-1',
          kind: 'credit_topup',
          gateway: 'stripe',
          payment_id: 'pi_1',
          order_id: 'cs_1',
          amount,
          currency: currency.toUpperCase(),
          paid_at: iso(AT),
        }),
      ]);
    }
  );

  it('waits for the money when checkout finishes before it arrives', async () => {
    await pay({ payment_status: 'unpaid' });
    expect(store.billing_payments).toEqual([]);

    await pay({}, 'checkout.session.async_payment_succeeded', AT + 86_400);
    expect(store.billing_payments).toEqual([
      expect.objectContaining({ amount: 1900, paid_at: iso(AT + 86_400) }),
    ]);
  });

  it('is sent again after a failed save', async () => {
    paymentsDown = true;
    expect((await pay()).status).toBe(500);
    expect(creditPurchase).toHaveBeenCalledTimes(1);

    paymentsDown = false;
    expect((await pay()).status).toBe(200);
    expect(store.billing_payments).toHaveLength(1);
  });

  it.each([
    [
      'another workspace',
      {
        metadata: {
          type: 'credit_topup',
          account_id: 'acc-2',
          package_key: 'small',
        },
      },
      'workspace',
    ],
    ['another amount', { amount_total: 100, currency: 'aed' }, 'amount'],
    ['another checkout', { id: 'cs_2' }, 'order'],
  ])(
    'keeps the first record over %s, and is not sent again',
    async (_, session, named) => {
      await pay();
      const saved = structuredClone(store.billing_payments);
      expect((await pay(session)).status).toBe(200);
      expect(store.billing_payments).toEqual(saved);
      expect(notices()).toHaveLength(1);
      expect(notices()[0].body).toContain(`a different ${named}`);
      expect(notices()[0].body).toContain('Stripe dashboard');
    }
  );

  it('sends a refund to the workspace of the first record', async () => {
    await pay();
    await pay({
      metadata: {
        type: 'credit_topup',
        account_id: 'acc-2',
        package_key: 'small',
      },
    });
    await refund('created');
    expect(store.payment_refunds[0].account_id).toBe('acc-1');
  });

  it('is left alone for a checkout that is not a top-up', async () => {
    expect((await pay({ metadata: {} })).status).toBe(200);
    expect(store.billing_payments).toEqual([]);
  });
});

describe('[BIL-009] Stripe refund events', () => {
  beforeEach(async () => {
    await pay();
  });

  it('records the refund against the payment it pays back', async () => {
    expect((await refund('created', { status: 'pending' })).status).toBe(200);
    expect(store.payment_refunds).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        gateway: 'stripe',
        kind: 'credit_topup',
        razorpay_refund_id: 're_1',
        razorpay_payment_id: 'pi_1',
        razorpay_order_id: 'cs_1',
        status: 'pending',
        status_at: iso(AT + 60),
        amount: 1900,
        payment_amount: 1900,
        currency: 'USD',
        refunded_at: iso(AT),
      }),
    ]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('tells the platform admins once when it completes', async () => {
    await refund('created');
    await refund('updated');
    await refund('created');
    expect(store.payment_refunds).toHaveLength(1);
    expect(store.payment_refunds[0].status).toBe('processed');
    expect(notices()).toEqual([
      expect.objectContaining({
        title: 'USD 19 refunded to Acme Homes',
        channels: { inApp: true, whatsapp: false, push: true },
      }),
    ]);
  });

  it.each(['failed', 'canceled'])(
    'says a %s refund did not reach the customer, and where to look',
    async (status) => {
      await refund('created', { status: 'pending' });
      await refund(status === 'failed' ? 'failed' : 'updated', { status });
      expect(store.payment_refunds[0].status).toBe('failed');
      expect(notices()).toEqual([
        expect.objectContaining({
          title: 'A refund of USD 19 to Acme Homes failed',
          body: expect.stringContaining('re_1 in the Stripe dashboard'),
          channels: { inApp: true, whatsapp: true, push: true },
        }),
      ]);
      expect(notices()[0].body).not.toContain('Razorpay');
    }
  );

  it('follows a bank that returns a completed refund, not an older event', async () => {
    await refund('created', {}, AT + 60);
    await refund('failed', { status: 'failed' }, AT + 600);
    await refund('updated', {}, AT + 300);
    expect(store.payment_refunds[0].status).toBe('failed');
    expect(notices()).toHaveLength(2);
  });

  it('keeps two part refunds of one payment apart', async () => {
    await refund('created', { amount: 500 });
    await refund('created', { amount: 700, id: 're_2' });
    expect(
      store.payment_refunds.map((row) => [row.amount, row.payment_amount])
    ).toEqual([
      [500, 1900],
      [700, 1900],
    ]);
  });

  it('finds a top-up bought before payments were saved', async () => {
    store.billing_payments = [];
    store.credit_transactions = [
      {
        account_id: 'acc-1',
        type: 'purchase',
        payment_gateway: 'stripe',
        gateway_payment_id: 'pi_1',
        gateway_order_id: 'cs_old',
      },
    ];
    await refund('created');
    expect(store.payment_refunds[0]).toMatchObject({
      account_id: 'acc-1',
      kind: 'credit_topup',
      razorpay_order_id: 'cs_old',
      payment_amount: null,
    });
  });

  it('keeps a refund no workspace here is known for', async () => {
    await refund('created', { payment_intent: null });
    expect(store.payment_refunds[0]).toMatchObject({
      account_id: null,
      kind: 'unmatched',
      razorpay_payment_id: 'ch_1',
    });
    expect(notices()[0].body).toContain('not recorded for any workspace');
  });

  it.each(['billing_payments', 'payment_refunds'])(
    'answers 500 while %s cannot be reached, so Stripe sends it again',
    async (table) => {
      downTable = table;
      expect((await refund('created')).status).toBe(500);
      expect(notify).not.toHaveBeenCalled();

      downTable = null;
      expect((await refund('created')).status).toBe(200);
      expect(store.payment_refunds).toHaveLength(1);
      expect(notices()).toHaveLength(1);
    }
  );

  it('acknowledges a refund that names no payment', async () => {
    const res = await refund('created', { payment_intent: null, charge: null });
    expect(res.status).toBe(200);
    expect(store.payment_refunds).toEqual([]);
  });

  it('takes no credits back by itself', async () => {
    creditPurchase.mockClear();
    await refund('created');
    expect(creditPurchase).not.toHaveBeenCalled();
    expect(store.credit_transactions).toEqual([]);
  });
});
