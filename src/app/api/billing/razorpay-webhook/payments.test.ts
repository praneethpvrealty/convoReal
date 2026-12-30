import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  store: {} as Record<string, Record<string, unknown>[]>,
  down: false,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.store);
    return {
      ...db,
      rpc: async (name: string, args: Row) =>
        name === 'save_billing_payment' && state.down
          ? { data: null, error: { message: 'connection lost' } }
          : db.rpc(name, args),
    };
  },
}));

const grant = vi.hoisted(() => vi.fn(async () => undefined));
const creditPurchase = vi.hoisted(() =>
  vi.fn(async () => ({ credited: true, credits: 500 }))
);
vi.mock('@/lib/credits/grant', () => ({
  grantSubscriptionCredits: grant,
  creditPurchase,
}));
const notify = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));
vi.mock('@/lib/credits/referral', () => ({
  processReferralConversion: vi.fn(async () => undefined),
}));

const { POST } = await import('./route');

const PAID_AT = 1_798_000_000;

const planPayment = {
  id: 'pay_plan',
  order_id: 'order_of_a_plan',
  invoice_id: 'inv_1',
  amount: 79900,
  currency: 'INR',
  status: 'captured',
  created_at: PAID_AT,
};

const savedPlanPayment = {
  account_id: 'acc-1',
  kind: 'subscription',
  gateway: 'razorpay',
  payment_id: 'pay_plan',
  order_id: 'order_of_a_plan',
  subscription_id: 'sub_1',
  invoice_id: 'inv_1',
  amount: 79900,
  currency: 'INR',
  paid_at: new Date(PAID_AT * 1000).toISOString(),
};

function post(event: unknown) {
  const rawBody = JSON.stringify(event);
  return POST(
    new Request('http://localhost/api/billing/razorpay-webhook', {
      method: 'POST',
      headers: {
        'x-razorpay-signature': crypto
          .createHmac('sha256', 'whsec_test')
          .update(rawBody)
          .digest('hex'),
      },
      body: rawBody,
    }) as never
  );
}

const subscriptionEvent = (
  type: 'activated' | 'charged' | 'cancelled',
  payment?: Row,
  {
    subscriptionId = 'sub_1',
    id,
  }: { subscriptionId?: string; id?: string } = {}
) =>
  post({
    ...(id ? { id } : {}),
    event: `subscription.${type}`,
    payload: {
      subscription: {
        entity: {
          id: subscriptionId,
          status: 'active',
          paid_count: 1,
          current_start: PAID_AT,
          current_end: PAID_AT + 2_592_000,
          plan_id: 'plan_unmapped',
        },
      },
      ...(payment ? { payment: { entity: payment } } : {}),
    },
  });

const oneTime = (payment: Row, event = 'payment.captured') =>
  post({
    event,
    payload: {
      payment: {
        entity: {
          id: 'pay_once',
          amount: 49900,
          currency: 'INR',
          status: 'captured',
          created_at: PAID_AT,
          ...payment,
        },
      },
    },
  });

const payments = () =>
  (state.store.billing_payments ?? []).map((row) => {
    const { id, created_at, ...facts } = row;
    expect(id && created_at).toBeTruthy();
    return facts;
  });

beforeEach(() => {
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'whsec_test');
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  grant.mockClear();
  creditPurchase.mockClear();
  notify.mockClear();
  state.down = false;
  state.store = {
    subscriptions: [
      { account_id: 'acc-1', plan: 'team', razorpay_subscription_id: 'sub_1' },
    ],
    subscription_events: [],
    razorpay_orders: [
      {
        account_id: 'acc-1',
        order_id: 'order_topup',
        package_key: 'small',
        amount: 49900,
        currency: 'INR',
        status: 'created',
      },
    ],
    account_marketplace_items: [
      {
        id: 'row-1',
        account_id: 'acc-1',
        marketplace_item_id: 'item-1',
        status: 'provisioned',
        flow_id: 'flow-1',
        razorpay_order_id: 'order_addon',
        razorpay_payment_id: null,
      },
    ],
    flows: [{ id: 'flow-1', status: 'draft' }],
    billing_payments: [],
    profiles: [{ user_id: 'boss', account_id: 'b', role: 'super_admin' }],
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[BIL-012] what Razorpay says was paid for a plan', () => {
  it('is saved with its order, subscription and invoice', async () => {
    expect((await subscriptionEvent('charged', planPayment)).status).toBe(200);
    expect(payments()).toEqual([savedPlanPayment]);
  });

  it.each([
    ['without event ids', undefined, undefined],
    ['with event ids', 'evt_activated', 'evt_charged'],
  ])(
    'is one row when the activation is reported first, %s',
    async (_, activatedId, chargedId) => {
      const { id, status } = planPayment;
      await subscriptionEvent('activated', { id, status }, { id: activatedId });
      expect(payments()).toEqual([
        {
          account_id: 'acc-1',
          kind: 'subscription',
          gateway: 'razorpay',
          payment_id: 'pay_plan',
          subscription_id: 'sub_1',
        },
      ]);

      await subscriptionEvent('charged', planPayment, { id: chargedId });
      expect(payments()).toEqual([savedPlanPayment]);
      expect(grant).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps a fact a later event leaves out', async () => {
    await subscriptionEvent('charged', planPayment, { id: 'evt_1' });
    await subscriptionEvent('charged', { id: 'pay_plan' }, { id: 'evt_2' });
    expect(payments()).toEqual([savedPlanPayment]);
  });

  it('stays empty where Razorpay said nothing, never a price of ours', async () => {
    vi.stubEnv('RAZORPAY_PLAN_TEAM_MONTHLY', 'plan_unmapped');
    await subscriptionEvent('charged', {
      id: 'pay_plan',
      amount: '',
      currency: null,
    });
    expect(payments()).toEqual([
      {
        account_id: 'acc-1',
        kind: 'subscription',
        gateway: 'razorpay',
        payment_id: 'pay_plan',
        subscription_id: 'sub_1',
      },
    ]);
  });

  it('is saved for a second subscription paid by mistake', async () => {
    state.store.subscription_events = [
      {
        account_id: 'acc-1',
        event_type: 'subscription_created',
        from_plan: 'team',
        to_plan: 'solo_pro',
        razorpay_event_id: 'sub_2',
        metadata: { cycle: 'monthly' },
      },
    ];
    Object.assign(state.store.subscriptions[0], { status: 'active' });
    await subscriptionEvent('charged', planPayment, {
      subscriptionId: 'sub_2',
    });
    expect(state.store.subscriptions[0].plan).toBe('team');
    expect(payments()).toEqual([
      { ...savedPlanPayment, subscription_id: 'sub_2' },
    ]);
  });

  it.each([
    ['an activation with nothing paid', 'activated', undefined],
    [
      'an activation that only authorised the card',
      'activated',
      { ...planPayment, status: 'authorized' },
    ],
    ['a cancellation', 'cancelled', planPayment],
  ] as const)('is not made up from %s', async (_, type, payment) => {
    expect((await subscriptionEvent(type, payment)).status).toBe(200);
    expect(payments()).toEqual([]);
  });

  it('is not saved for a subscription of no workspace here', async () => {
    await subscriptionEvent('charged', planPayment, {
      subscriptionId: 'sub_gone',
    });
    expect(payments()).toEqual([]);
  });

  it('is reported again after a failed save, without a second grant', async () => {
    state.down = true;
    expect((await subscriptionEvent('charged', planPayment)).status).toBe(500);
    expect(grant).toHaveBeenCalledTimes(1);

    state.down = false;
    expect((await subscriptionEvent('charged', planPayment)).status).toBe(200);
    expect(payments()).toEqual([savedPlanPayment]);
    expect(grant).toHaveBeenCalledTimes(1);
  });

  it('adds nothing to the events Admin → Billing counts as revenue', async () => {
    await subscriptionEvent('activated', planPayment, { id: 'evt_1' });
    await subscriptionEvent('charged', planPayment, { id: 'evt_2' });
    expect(
      state.store.subscription_events.map(
        (row) => (row.metadata as Row).amount ?? null
      )
    ).toEqual([null, 79900]);
  });
});

describe('[BIL-012] what Razorpay says was paid once', () => {
  it.each([
    ['order_topup', 'credit_topup'],
    ['order_addon', 'marketplace'],
  ])('is saved for %s, once over both its events', async (order_id, kind) => {
    await oneTime({ order_id });
    await oneTime({ order_id }, 'order.paid');
    expect(payments()).toEqual([
      {
        account_id: 'acc-1',
        kind,
        gateway: 'razorpay',
        payment_id: 'pay_once',
        order_id,
        amount: 49900,
        currency: 'INR',
        paid_at: new Date(PAID_AT * 1000).toISOString(),
      },
    ]);
  });

  it.each(['order_topup', 'order_addon'])(
    'holds nothing back from the buyer of %s when it cannot be saved',
    async (order_id) => {
      state.down = true;
      expect((await oneTime({ order_id })).status).toBe(500);
      if (order_id === 'order_topup') {
        expect(creditPurchase).toHaveBeenCalledTimes(1);
        expect(state.store.razorpay_orders[0].status).toBe('created');
      } else {
        expect(state.store.account_marketplace_items[0].status).toBe('enabled');
        expect(state.store.flows[0].status).toBe('active');
      }

      state.down = false;
      expect((await oneTime({ order_id })).status).toBe(200);
      expect(payments()).toHaveLength(1);
      if (order_id === 'order_topup') {
        expect(state.store.razorpay_orders[0].status).toBe('paid');
      }
    }
  );

  it('is not saved for an order of no workspace here', async () => {
    expect((await oneTime({ order_id: 'order_gone' })).status).toBe(200);
    expect(payments()).toEqual([]);
  });
});

describe('[BIL-012] a payment Razorpay reports with different details', () => {
  const notices = () =>
    notify.mock.calls.map(
      (call) => (call as unknown[])[0] as Record<string, unknown>
    );

  it('stays with the workspace it was first saved for', async () => {
    await subscriptionEvent('charged', planPayment, { id: 'evt_1' });
    Object.assign(state.store.subscriptions[0], { account_id: 'acc-2' });
    const res = await subscriptionEvent('charged', planPayment, {
      id: 'evt_2',
    });

    expect(payments()).toEqual([savedPlanPayment]);
    expect(res.status).toBe(200);
    expect(notices()).toEqual([
      expect.objectContaining({
        userId: 'boss',
        type: 'payment_record',
        body: expect.stringMatching(
          /pay_plan is already saved with a different workspace\. .*Razorpay dashboard/
        ),
        channels: { inApp: true, whatsapp: false, push: true },
      }),
    ]);
  });

  it.each([
    [{ amount: 100, currency: 'USD' }, 'amount, currency'],
    [{ invoice_id: 'inv_2' }, 'invoice'],
    [{ order_id: 'order_2', created_at: PAID_AT + 1 }, 'order, date'],
  ])(
    'keeps the first facts over %o, and is not sent again',
    async (change, named) => {
      await subscriptionEvent('charged', planPayment);
      const res = await subscriptionEvent('charged', {
        ...planPayment,
        ...change,
      });
      expect(res.status).toBe(200);
      expect(payments()).toEqual([savedPlanPayment]);
      expect(notices()).toHaveLength(1);
      expect(notices()[0].body).toContain(`a different ${named}.`);
      expect(grant).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps its first kind when an order of ours names the same payment', async () => {
    await subscriptionEvent('charged', planPayment);
    await oneTime({ id: 'pay_plan', order_id: 'order_topup' });
    expect(payments()).toEqual([savedPlanPayment]);
    expect(notices()[0].body).toContain('a different kind, order, amount.');
  });

  it('says nothing about the same report sent twice', async () => {
    await subscriptionEvent('charged', planPayment, { id: 'evt_1' });
    await subscriptionEvent('charged', planPayment, { id: 'evt_2' });
    expect(notify).not.toHaveBeenCalled();
  });
});
