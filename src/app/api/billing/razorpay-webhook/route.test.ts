import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { memorySupabase } from '@/test/memory-supabase';

// Stateful on purpose: a redelivery finds the rows the first delivery wrote.
type Row = Record<string, unknown>;
let beforeWrite: (() => void) | null = null;
let failTable: string | null = null;
let accountGone = false;
let store: {
  subscriptions: Row[];
  subscription_events: Row[];
  [table: string]: Row[];
};

function resetStore() {
  store = {
    subscriptions: [
      { account_id: 'acc-1', plan: 'team', razorpay_subscription_id: 'sub_1' },
    ],
    subscription_events: [],
  };
}

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(store);
    return {
      ...db,
      from(table: string) {
        const builder = db.from(table);
        if (beforeWrite && table === 'subscriptions') {
          const act = beforeWrite;
          return {
            ...builder,
            update(values: Row) {
              act();
              return builder.update(values);
            },
          };
        }
        if (accountGone && table === 'subscriptions') {
          return {
            ...builder,
            insert: async () => ({
              error: { code: '23503', message: 'account does not exist' },
            }),
          };
        }
        if (table !== failTable) return builder;
        return {
          ...builder,
          update: () => {
            const failed = {
              eq: () => failed,
              is: () => failed,
              or: () => failed,
              select: async () => ({
                data: null,
                error: { message: 'write failed' },
              }),
            };
            return failed;
          },
        };
      },
    };
  },
}));

const grantMock = vi.fn(async () => undefined);
const creditPurchaseMock = vi.fn(async () => ({}));
vi.mock('@/lib/credits/grant', () => ({
  grantSubscriptionCredits: (...args: unknown[]) => grantMock(...(args as [])),
  creditPurchase: (...args: unknown[]) => creditPurchaseMock(...(args as [])),
}));

const referralMock = vi.fn(async () => undefined);
vi.mock('@/lib/credits/referral', () => ({
  processReferralConversion: (...args: unknown[]) =>
    referralMock(...(args as [])),
}));

const notifyMock = vi.fn();
vi.mock('@/lib/notifications/create', () => ({
  createNotification: async (...args: unknown[]) => notifyMock(...args),
}));

const { POST } = await import('./route');

const SECRET = 'whsec_test';

function chargedEvent(
  withId: boolean,
  opts: { paymentId?: string | null } = {}
) {
  const paymentId = 'paymentId' in opts ? opts.paymentId : 'pay_1';
  return {
    ...(withId ? { id: 'evt_charged_1' } : {}),
    event: 'subscription.charged',
    payload: {
      subscription: {
        entity: {
          id: 'sub_1',
          current_start: 1_700_000_000,
          current_end: 1_702_592_000,
          plan_id: 'plan_team_monthly',
        },
      },
      payment: {
        entity: { ...(paymentId ? { id: paymentId } : {}), amount: 79900 },
      },
    },
  };
}

function subscriptionEvent(type: string, id: string, paidCount = 1) {
  return {
    event: type,
    payload: {
      subscription: {
        entity: {
          id,
          status: 'active',
          paid_count: paidCount,
          current_start: 1_700_000_000,
          current_end: 1_702_592_000,
          plan_id: 'plan_unmapped',
        },
      },
      ...(type === 'subscription.charged'
        ? { payment: { entity: { id: `pay_${id}`, amount: 219900 } } }
        : {}),
    },
  };
}

function post(event: unknown, secret = SECRET) {
  const rawBody = JSON.stringify(event);
  const signature = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  return POST(
    new Request('http://localhost/api/billing/razorpay-webhook', {
      method: 'POST',
      headers: { 'x-razorpay-signature': signature },
      body: rawBody,
    }) as never
  );
}

beforeEach(() => {
  resetStore();
  failTable = null;
  accountGone = false;
  beforeWrite = null;
  grantMock.mockClear();
  referralMock.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
});
afterEach(() => {
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  vi.restoreAllMocks();
});

describe('POST /api/billing/razorpay-webhook — redelivery dedup', () => {
  it('rejects an invalid signature and grants nothing', async () => {
    const res = await post(chargedEvent(true), 'wrong-secret');
    expect(res.status).toBe(401);
    expect(grantMock).not.toHaveBeenCalled();
  });

  it('dedups redelivery when the event carries a top-level id (grants once)', async () => {
    const res1 = await post(chargedEvent(true));
    const res2 = await post(chargedEvent(true));
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    // Delivery #2 finds the subscription_events row inserted by #1.
    expect(grantMock).toHaveBeenCalledTimes(1);
  });

  it('dedups an id-less redelivery by its per-charge payment id (grants once)', async () => {
    // Razorpay retries webhooks and some deliveries lack a top-level
    // event id. The dedup now falls back to the payment entity id, so a
    // redelivered charge is still recognized as already-processed.
    await post(chargedEvent(false));
    await post(chargedEvent(false));
    await post(chargedEvent(false));
    expect(grantMock).toHaveBeenCalledTimes(1);
  });

  it('grants a renewal that carries neither an event id nor a payment id', async () => {
    // Without a stable ref the paid period decides: the same period never
    // grants twice, and the next one always does.
    await post(chargedEvent(false, { paymentId: null }));
    await post(chargedEvent(false, { paymentId: null }));
    expect(grantMock).toHaveBeenCalledTimes(1);

    const renewal = chargedEvent(false, { paymentId: null });
    renewal.payload.subscription.entity.current_start = 1_702_592_000;
    renewal.payload.subscription.entity.current_end = 1_705_270_400;
    await post(renewal);
    expect(grantMock).toHaveBeenCalledTimes(2);
  });

  it('[BIL-003] grants once when activated and charged report one payment', async () => {
    await post(subscriptionEvent('subscription.activated', 'sub_1'));
    await post(chargedEvent(false));
    expect(grantMock).toHaveBeenCalledTimes(1);
  });
});

describe('[BIL-001] a checkout becomes a plan only when it is charged', () => {
  beforeEach(() => {
    store.subscriptions = [
      { account_id: 'acc-2', plan: 'starter', status: 'active' },
    ];
    store.subscription_events = [
      {
        account_id: 'acc-2',
        event_type: 'subscription_created',
        from_plan: 'starter',
        to_plan: 'solo_pro',
        razorpay_event_id: 'sub_checkout',
        metadata: { cycle: 'quarterly' },
      },
    ];
  });

  it.each([
    ['subscription.authenticated', 0],
    ['subscription.activated', 0],
    ['subscription.cancelled', 0],
    ['subscription.pending', 0],
    ['subscription.halted', 0],
  ])('%s with no charge leaves the account on Starter', async (type, paid) => {
    const before = structuredClone(store.subscriptions);
    const res = await post(subscriptionEvent(type, 'sub_checkout', paid));
    expect(res.status).toBe(200);
    expect(store.subscriptions).toEqual(before);
    expect(grantMock).not.toHaveBeenCalled();
  });

  it.each(['subscription.activated', 'subscription.charged'])(
    '%s with a charge starts the plan that was bought',
    async (type) => {
      const res = await post(subscriptionEvent(type, 'sub_checkout', 1));
      expect(res.status).toBe(200);
      expect(store.subscriptions[0]).toMatchObject({
        account_id: 'acc-2',
        plan: 'solo_pro',
        status: 'active',
        billing_cycle: 'quarterly',
        razorpay_subscription_id: 'sub_checkout',
      });
      expect(grantMock).toHaveBeenCalledWith(
        'acc-2',
        'solo_pro',
        '3month',
        expect.objectContaining({ isNewCycle: true })
      );
      expect(referralMock).toHaveBeenCalledWith('acc-2', 'solo_pro');
    }
  );

  it('grants once across activated, charged and a redelivery', async () => {
    await post(subscriptionEvent('subscription.activated', 'sub_checkout', 1));
    await post(subscriptionEvent('subscription.charged', 'sub_checkout', 1));
    await post(subscriptionEvent('subscription.activated', 'sub_checkout', 1));
    expect(grantMock).toHaveBeenCalledTimes(1);
  });

  it('records every payment under its own id, never the checkout row id', async () => {
    store.subscriptions[0] = {
      account_id: 'acc-2',
      plan: 'team',
      status: 'active',
      razorpay_subscription_id: 'sub_team',
    };
    await post(subscriptionEvent('subscription.activated', 'sub_checkout', 1));
    expect(store.subscription_events).toHaveLength(2);
    expect(store.subscription_events[1]).toMatchObject({
      event_type: 'payment_succeeded',
      razorpay_event_id: 'subscription.activated:sub_checkout:1702592000',
      metadata: { duplicate_subscription: 'sub_checkout' },
    });
  });

  it('acknowledges a subscription no checkout of ours opened', async () => {
    const before = structuredClone(store);
    const res = await post(
      subscriptionEvent('subscription.charged', 'sub_foreign', 1)
    );
    expect(res.status).toBe(200);
    expect(store).toEqual(before);
  });

  it('answers 500 when the plan cannot be saved, so Razorpay retries', async () => {
    failTable = 'subscriptions';
    const res = await post(
      subscriptionEvent('subscription.charged', 'sub_checkout', 1)
    );
    expect(res.status).toBe(500);
    expect(grantMock).not.toHaveBeenCalled();
  });
});

describe('[BIL-005] the first charge after a scheduled plan change', () => {
  const renewal = (planId: string, currentEnd: number) => {
    const event = chargedEvent(false, { paymentId: `pay_${currentEnd}` });
    event.payload.subscription.entity.plan_id = planId;
    event.payload.subscription.entity.current_end = currentEnd;
    return event;
  };
  const PERIOD_END = 1_702_592_000;
  const NEXT_END = PERIOD_END + 2_592_000;

  beforeEach(() => {
    vi.stubEnv('RAZORPAY_PLAN_SOLO_PRO_MONTHLY', 'plan_solo');
    vi.stubEnv('RAZORPAY_PLAN_TEAM_MONTHLY', 'plan_team');
    store.subscriptions = [
      {
        account_id: 'acc-1',
        plan: 'team',
        status: 'active',
        razorpay_subscription_id: 'sub_1',
        razorpay_plan_id: 'plan_team',
        current_period_end: new Date(PERIOD_END * 1000).toISOString(),
        pending_plan: 'solo_pro',
        pending_plan_effective_at: new Date(PERIOD_END * 1000).toISOString(),
      },
    ];
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['before', 'team', 'solo_pro'],
    ['after', 'solo_pro', null],
  ])(
    'moves to the plan that was charged %s our own switch',
    async (_when, plan, pending) => {
      Object.assign(store.subscriptions[0], { plan, pending_plan: pending });
      await post(renewal('plan_solo', NEXT_END));
      expect(store.subscriptions[0]).toMatchObject({
        plan: 'solo_pro',
        razorpay_plan_id: 'plan_solo',
        pending_plan: null,
        pending_plan_effective_at: null,
      });
      expect(grantMock).toHaveBeenCalledTimes(1);
      expect(grantMock).toHaveBeenCalledWith(
        'acc-1',
        'solo_pro',
        'monthly',
        expect.anything()
      );
    }
  );

  it('ignores the plan on a charge that is not for a later period', async () => {
    const before = structuredClone(store.subscriptions);
    await post(renewal('plan_solo', PERIOD_END));
    expect(store.subscriptions).toEqual(before);
    expect(grantMock).not.toHaveBeenCalled();
  });

  it('keeps a plan an admin set when the same Razorpay plan renews', async () => {
    Object.assign(store.subscriptions[0], {
      plan: 'agency',
      pending_plan: null,
      pending_plan_effective_at: null,
    });
    await post(renewal('plan_team', NEXT_END));
    expect(store.subscriptions[0].plan).toBe('agency');
  });

  describe('when Razorpay did not make the change', () => {
    const at = (end: number) => new Date(end * 1000).toISOString();
    const chosen = (event_type: string, to_plan: string, day: number): Row => ({
      account_id: 'acc-1',
      event_type,
      to_plan,
      metadata: { effective_at: at(PERIOD_END) },
      created_at: `2023-12-0${day}T00:00:00.000Z`,
    });

    it.each([
      ['before', 'team', 'solo_pro'],
      ['after', 'solo_pro', null],
      ['after', 'starter', null],
    ])(
      'keeps the plan that was charged %s our own switch (%s)',
      async (_when, plan, pending) => {
        Object.assign(store.subscriptions[0], {
          plan,
          pending_plan: pending,
          canceled_at: at(PERIOD_END),
        });
        store.subscription_events = [
          chosen('downgrade_scheduled', pending ?? plan, 1),
          { ...chosen('payment_succeeded', 'team', 2) },
        ];
        await post(renewal('plan_team', NEXT_END));
        expect(store.subscriptions[0]).toMatchObject({
          plan: 'team',
          status: 'active',
          razorpay_plan_id: 'plan_team',
          pending_plan: null,
          pending_plan_effective_at: null,
          canceled_at: null,
        });
        expect(grantMock).toHaveBeenCalledTimes(1);
        expect(grantMock).toHaveBeenCalledWith(
          'acc-1',
          'team',
          'monthly',
          expect.anything()
        );
      }
    );

    it('leaves a plan an admin set after the switch', async () => {
      Object.assign(store.subscriptions[0], {
        plan: 'solo_pro',
        pending_plan: null,
      });
      store.subscription_events = [
        chosen('downgrade_scheduled', 'solo_pro', 1),
        chosen('admin_override', 'solo_pro', 2),
      ];
      await post(renewal('plan_team', NEXT_END));
      expect(store.subscriptions[0].plan).toBe('solo_pro');
    });

    it.each([
      ['still waiting', 'team', 'solo_pro'],
      ['already made', 'solo_pro', null],
    ])(
      'does not undo a change %s for a late charge of the cycle before it',
      async (_name, plan, pending) => {
        Object.assign(store.subscriptions[0], {
          plan,
          pending_plan: pending,
          pending_plan_effective_at: pending ? at(NEXT_END) : null,
        });
        store.subscription_events = [
          {
            ...chosen('downgrade_scheduled', 'solo_pro', 1),
            metadata: { effective_at: at(NEXT_END) },
          },
        ];
        await post(renewal('plan_team', NEXT_END));
        expect(store.subscriptions[0]).toMatchObject({
          plan,
          pending_plan: pending,
        });
      }
    );
  });
});

describe('[BIL-007] a renewal payment that fails', () => {
  const DAY = 86_400_000;
  const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
  const seconds = (days: number) =>
    Math.floor((Date.now() + days * DAY) / 1000);
  let statuses: Record<string, string>;
  const row = () => store.subscriptions[0];
  const events = () => store.subscription_events.map((e) => e.event_type);

  /** Razorpay's entity already names the new, unpaid period. */
  const send = (type: string, status: string) => {
    statuses.sub_1 = status;
    return deliver(type, status);
  };
  const deliver = (type: string, status: string) =>
    post({
      event: `subscription.${type}`,
      payload: {
        subscription: {
          entity: {
            id: 'sub_1',
            status,
            plan_id: 'plan_team',
            paid_count: 1,
            current_start: seconds(-1),
            current_end: seconds(29),
          },
        },
        ...(type === 'charged'
          ? { payment: { entity: { id: 'pay_retry', amount: 249900 } } }
          : {}),
      },
    });
  /** What reconcile_subscriptions() does every five minutes. */
  const reconcile = () => {
    const end = Date.parse(String(row().current_period_end));
    if (row().status === 'past_due' && end <= Date.now() - DAY / 2) {
      row().plan = 'starter';
    }
  };

  beforeEach(() => {
    vi.stubEnv('RAZORPAY_PLAN_TEAM_MONTHLY', 'plan_team');
    stubRazorpayKeys();
    statuses = { sub_1: 'active' };
    vi.stubGlobal('fetch', fakeRazorpaySubscriptions({ statuses }).fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    notifyMock.mockClear();
    store = {
      subscriptions: [
        {
          account_id: 'acc-1',
          plan: 'team',
          status: 'active',
          razorpay_subscription_id: 'sub_1',
          razorpay_plan_id: 'plan_team',
          current_period_end: iso(-1),
        },
      ],
      subscription_events: [],
      accounts: [{ id: 'acc-1', owner_user_id: 'owner-1' }],
      account_plan_limits: [
        { account_id: 'acc-1', effective_period_end: iso(-1) },
      ],
    };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('keeps the plan while Razorpay retries and tells the owner once', async () => {
    for (let day = 0; day < 4; day++) {
      expect((await send('pending', 'pending')).status).toBe(200);
      reconcile();
    }
    expect(row()).toMatchObject({ plan: 'team', status: 'grace_period' });
    expect(events()).toEqual(['payment_failed']);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        userId: 'owner-1',
        type: 'payment_failed',
        body: expect.stringMatching(/keep your Team plan/),
      })
    );
  });

  it('goes back to normal when a retry is paid', async () => {
    await send('pending', 'pending');
    await send('activated', 'active');
    await send('charged', 'active');
    expect(row()).toMatchObject({ plan: 'team', status: 'active' });
    expect(Date.parse(String(row().current_period_end))).toBeGreaterThan(
      Date.now()
    );
    expect(grantMock).toHaveBeenCalledTimes(1);
  });

  it('ends the plan once Razorpay gives up, and says so', async () => {
    await send('pending', 'pending');
    await send('halted', 'halted');
    reconcile();
    expect(row()).toMatchObject({ plan: 'starter', status: 'past_due' });
    expect(events()).toEqual(['payment_failed', 'payment_failed']);
    expect(notifyMock).toHaveBeenCalledTimes(2);
    expect(notifyMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Your Team plan has ended' })
    );
  });

  it('gives the plan back when the payment is made after all', async () => {
    await send('halted', 'halted');
    reconcile();
    expect(row().plan).toBe('starter');

    await send('charged', 'active');
    reconcile();
    expect(row()).toMatchObject({ plan: 'team', status: 'active' });
    expect(grantMock).toHaveBeenCalledTimes(1);
    expect(grantMock).toHaveBeenCalledWith(
      'acc-1',
      'team',
      'monthly',
      expect.anything()
    );
  });

  it('gives the plan back even if it is taken away while the payment is recorded', async () => {
    await send('halted', 'halted');
    beforeWrite = () => {
      row().plan = 'starter';
    };
    await send('charged', 'active');
    expect(row()).toMatchObject({ plan: 'team', status: 'active' });
  });

  it('gives nothing for a card changed with no payment', async () => {
    await send('halted', 'halted');
    reconcile();
    const before = structuredClone(row());
    await send('activated', 'active');
    expect(row()).toEqual(before);
    expect(grantMock).not.toHaveBeenCalled();
    expect(events()).not.toContain('payment_succeeded');
  });

  it('says which plan to restore by hand when Razorpay names one we do not know', async () => {
    await send('halted', 'halted');
    reconcile();
    vi.stubEnv('RAZORPAY_PLAN_TEAM_MONTHLY', 'plan_team_new');
    await send('charged', 'active');
    expect(console.error).toHaveBeenCalledWith(
      expect.stringMatching(/acc-1 paid on sub_1.*set its plan by hand/)
    );
  });

  it.each(['pending', 'halted'])(
    'ignores a %s event delivered after the payment went through',
    async (type) => {
      await send('charged', 'active');
      const before = structuredClone(row());
      await deliver(type, type);
      expect(row()).toEqual(before);
      expect(notifyMock).not.toHaveBeenCalled();
    }
  );

  it('does not go back to retrying when the events arrive in the wrong order', async () => {
    await send('halted', 'halted');
    await deliver('pending', 'pending');
    expect(row().status).toBe('past_due');
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });

  it('answers 500 while Razorpay cannot be asked, so the event comes again', async () => {
    vi.stubGlobal(
      'fetch',
      fakeRazorpaySubscriptions({ statuses, faults: { GET: 'unreachable' } })
        .fetchMock
    );
    const before = structuredClone(store);
    expect((await deliver('halted', 'halted')).status).toBe(500);
    expect(store).toEqual(before);
  });
});

describe('[BIL-006] events for a workspace that was deleted', () => {
  const empty = { subscriptions: [], subscription_events: [] };

  it.each([
    'subscription.activated',
    'subscription.charged',
    'subscription.cancelled',
    'subscription.pending',
    'subscription.halted',
  ])('[BIL-006] acknowledges %s and creates nothing', async (type) => {
    store = structuredClone(empty);
    const res = await post(subscriptionEvent(type, 'sub_gone', 1));

    expect(res.status).toBe(200);
    expect(store).toEqual(empty);
    expect(grantMock).not.toHaveBeenCalled();
    expect(referralMock).not.toHaveBeenCalled();
  });

  it('[BIL-006] logs a charge as an error naming the payment to refund', async () => {
    store = structuredClone(empty);
    await post(subscriptionEvent('subscription.charged', 'sub_gone', 1));
    expect(console.error).toHaveBeenCalledWith(
      expect.stringMatching(/pay_sub_gone.*sub_gone.*refund/)
    );

    vi.mocked(console.error).mockClear();
    await post(subscriptionEvent('subscription.cancelled', 'sub_gone', 1));
    expect(console.error).not.toHaveBeenCalled();
  });

  it('[BIL-006] retries, then settles, when the workspace goes while its first charge is recorded', async () => {
    store = {
      subscriptions: [],
      subscription_events: [
        {
          account_id: 'acc-gone',
          event_type: 'subscription_created',
          to_plan: 'team',
          razorpay_event_id: 'sub_racing',
          metadata: { cycle: 'monthly' },
        },
      ],
    };
    accountGone = true;
    const charged = subscriptionEvent('subscription.charged', 'sub_racing', 1);

    expect((await post(charged)).status).toBe(500);
    expect(store.subscriptions).toEqual([]);
    expect(grantMock).not.toHaveBeenCalled();

    store.subscription_events = [];
    expect((await post(charged)).status).toBe(200);
    expect(store).toEqual(empty);
  });
});
