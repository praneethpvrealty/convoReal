import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const grantMock = vi.fn<(...args: unknown[]) => Promise<void>>(
  async () => undefined
);
vi.mock('@/lib/credits/grant', () => ({
  grantSubscriptionCredits: (...args: unknown[]) => grantMock(...args),
}));
const referralMock = vi.fn<(...args: unknown[]) => Promise<void>>(
  async () => undefined
);
vi.mock('@/lib/credits/referral', () => ({
  processReferralConversion: (...args: unknown[]) => referralMock(...args),
}));

const { activateCheckout, confirmPaidCheckout, recordPaidPeriod } =
  await import('./paid-subscription');

type Row = Record<string, unknown>;
let tables: { subscriptions: Row[]; subscription_events: Row[] };
const admin = () => memorySupabase(tables) as never;

const START = 1_800_000_000;
const END = START + 30 * 86_400;

function razorpaySubscription(overrides: Row = {}) {
  return {
    id: 'sub_new',
    plan_id: 'plan_solo_pro_monthly',
    status: 'active',
    paid_count: 1,
    current_start: START,
    current_end: END,
    ...overrides,
  };
}

function parsed(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'sub_new',
    planId: 'plan_solo_pro_monthly',
    status: 'active',
    paidCount: 1,
    currentStart: START,
    currentEnd: END,
    ...overrides,
  };
}

function checkoutEvent(id: string, plan = 'solo_pro', ageDays = 0): Row {
  return {
    account_id: 'acc-1',
    event_type: 'subscription_created',
    from_plan: 'starter',
    to_plan: plan,
    razorpay_event_id: id,
    metadata: { cycle: 'annual' },
    created_at: new Date(Date.now() - ageDays * 86_400_000).toISOString(),
  };
}

function mockRazorpay(byId: Record<string, Row>) {
  const fetchMock = vi.fn(async (url: string) => {
    const entity = byId[url.split('/').pop()!];
    return entity
      ? new Response(JSON.stringify(entity), { status: 200 })
      : new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  tables = { subscriptions: [], subscription_events: [] };
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
  grantMock.mockClear();
  referralMock.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[BIL-001] activateCheckout', () => {
  const checkout = {
    accountId: 'acc-1',
    plan: 'solo_pro',
    cycle: 'annual',
  } as const;

  it('starts the plan on an account that has no subscription row yet', async () => {
    const result = await activateCheckout(admin(), checkout, parsed());
    expect(result).toEqual({
      activated: true,
      fromPlan: 'starter',
      plan: 'solo_pro',
    });
    expect(tables.subscriptions).toHaveLength(1);
    expect(tables.subscriptions[0]).toMatchObject({
      account_id: 'acc-1',
      plan: 'solo_pro',
      status: 'active',
      billing_cycle: 'annual',
      razorpay_subscription_id: 'sub_new',
      current_period_end: new Date(END * 1000).toISOString(),
    });
    expect(referralMock).toHaveBeenCalledWith('acc-1', 'solo_pro');
  });

  it('grants the period once however many times the payment is reported', async () => {
    await activateCheckout(admin(), checkout, parsed());
    await activateCheckout(admin(), checkout, parsed());
    expect(grantMock).toHaveBeenCalledTimes(1);
    expect(grantMock).toHaveBeenCalledWith('acc-1', 'solo_pro', 'annual', {
      isNewCycle: true,
      periodEnd: new Date(END * 1000).toISOString(),
    });
  });

  it('clears what an earlier canceled subscription left on the row', async () => {
    tables.subscriptions.push({
      account_id: 'acc-1',
      plan: 'starter',
      status: 'canceled',
      razorpay_subscription_id: 'sub_old',
      current_period_end: '2020-01-01T00:00:00.000Z',
      canceled_at: '2019-12-01T00:00:00.000Z',
      pending_plan: 'starter',
      pending_plan_effective_at: '2020-01-01T00:00:00.000Z',
    });
    await activateCheckout(admin(), checkout, parsed());
    expect(tables.subscriptions[0]).toMatchObject({
      plan: 'solo_pro',
      status: 'active',
      canceled_at: null,
      pending_plan: null,
      pending_plan_effective_at: null,
    });
  });

  it('keeps a higher plan that is already being paid for', async () => {
    tables.subscriptions.push({
      account_id: 'acc-1',
      plan: 'team',
      status: 'active',
      razorpay_subscription_id: 'sub_team',
      current_period_end: '2027-02-01T00:00:00.000Z',
    });
    const before = structuredClone(tables.subscriptions[0]);
    const result = await activateCheckout(admin(), checkout, parsed());
    expect(result).toEqual({
      activated: false,
      fromPlan: 'team',
      plan: 'team',
    });
    expect(tables.subscriptions[0]).toEqual(before);
    expect(grantMock).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('refund or cancel one of them')
    );
  });
});

describe('[BIL-001] two checkouts paid at the same moment', () => {
  const pay = (id: string, plan: 'solo_pro' | 'team') =>
    activateCheckout(
      admin(),
      { accountId: 'acc-1', plan, cycle: 'monthly' },
      parsed({ id })
    );

  beforeEach(() => {
    tables.subscriptions.push({
      account_id: 'acc-1',
      plan: 'starter',
      status: 'active',
      razorpay_subscription_id: null,
    });
  });

  it('lets one start the plan and flags the other for a refund', async () => {
    const results = await Promise.all([
      pay('sub_a', 'solo_pro'),
      pay('sub_b', 'solo_pro'),
    ]);
    expect(results.map((r) => r.activated).sort()).toEqual([false, true]);
    expect(grantMock).toHaveBeenCalledTimes(1);
    expect(tables.subscriptions[0]).toMatchObject({
      plan: 'solo_pro',
      razorpay_subscription_id: results[0].activated ? 'sub_a' : 'sub_b',
    });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('refund or cancel one of them')
    );
  });

  it('ends on the higher plan whichever lands first', async () => {
    await Promise.all([pay('sub_a', 'solo_pro'), pay('sub_b', 'team')]);
    expect(tables.subscriptions[0]).toMatchObject({
      plan: 'team',
      razorpay_subscription_id: 'sub_b',
    });
  });

  it('steps back when the subscription it read as past due is paid meanwhile', async () => {
    tables.subscriptions[0] = {
      account_id: 'acc-1',
      plan: 'team',
      status: 'past_due',
      razorpay_subscription_id: 'sub_team',
      current_period_end: '2026-01-01T00:00:00.000Z',
    };
    const [checkout] = await Promise.all([
      pay('sub_a', 'solo_pro'),
      recordPaidPeriod(admin(), 'acc-1', parsed({ id: 'sub_team' }), {}),
    ]);
    expect(checkout).toEqual({
      activated: false,
      fromPlan: 'team',
      plan: 'team',
    });
    expect(tables.subscriptions[0]).toMatchObject({
      plan: 'team',
      status: 'active',
      razorpay_subscription_id: 'sub_team',
    });
  });

  it.each(['grace_period', 'past_due'])(
    '[BIL-007] cancels the subscription it replaces when that one was %s',
    async (status) => {
      Object.assign(tables, { subscription_cancellations: [] });
      tables.subscriptions[0] = {
        account_id: 'acc-1',
        plan: 'starter',
        status,
        razorpay_subscription_id: 'sub_old',
      };
      await pay('sub_a', 'team');
      await pay('sub_a', 'team');
      expect(tables.subscriptions[0]).toMatchObject({
        plan: 'team',
        status: 'active',
        razorpay_subscription_id: 'sub_a',
      });
      expect(
        (tables as Record<string, unknown[]>).subscription_cancellations
      ).toEqual([
        expect.objectContaining({
          account_id: 'acc-1',
          razorpay_subscription_id: 'sub_old',
        }),
      ]);
    }
  );

  it.each([
    ['a plan the owner cancelled', 'canceled', 'sub_old'],
    ['a sandbox plan', 'past_due', 'sub_mock_old'],
    ['no subscription', 'past_due', null],
  ])(
    '[BIL-007] cancels nothing when it replaces %s',
    async (_name, status, id) => {
      Object.assign(tables, { subscription_cancellations: [] });
      tables.subscriptions[0] = {
        account_id: 'acc-1',
        plan: 'starter',
        status,
        razorpay_subscription_id: id,
      };
      await pay('sub_a', 'team');
      expect(
        (tables as Record<string, unknown[]>).subscription_cancellations
      ).toEqual([]);
    }
  );

  it('never lets a late event of the replaced subscription take the row back', async () => {
    await pay('sub_b', 'team');
    const before = structuredClone(tables.subscriptions[0]);
    const later = parsed({ id: 'sub_a', currentEnd: END + 86_400 });
    const { isNewPeriod } = await recordPaidPeriod(admin(), 'acc-1', later, {});
    expect(isNewPeriod).toBe(false);
    expect(tables.subscriptions[0]).toEqual(before);
  });
});

describe('[BIL-001] confirmPaidCheckout', () => {
  it('activates a checkout Razorpay says was charged', async () => {
    tables.subscription_events.push(checkoutEvent('sub_new'));
    mockRazorpay({ sub_new: razorpaySubscription() });
    expect(await confirmPaidCheckout(admin(), 'acc-1')).toBe('solo_pro');
    expect(tables.subscriptions[0]).toMatchObject({ plan: 'solo_pro' });
    expect(tables.subscription_events[1]).toMatchObject({
      event_type: 'subscription_activated',
      from_plan: 'starter',
      to_plan: 'solo_pro',
    });
  });

  it.each([
    ['never paid', { status: 'created', paid_count: 0 }],
    ['only authorised', { status: 'authenticated', paid_count: 0 }],
    ['active with no charge', { status: 'active', paid_count: 0 }],
    ['cancelled', { status: 'cancelled', paid_count: 1 }],
  ])('leaves the account alone when the checkout was %s', async (_n, state) => {
    tables.subscription_events.push(checkoutEvent('sub_new'));
    mockRazorpay({ sub_new: razorpaySubscription(state) });
    expect(await confirmPaidCheckout(admin(), 'acc-1')).toBeNull();
    expect(tables.subscriptions).toEqual([]);
    expect(grantMock).not.toHaveBeenCalled();
  });

  it('looks past an abandoned checkout to the one that was paid', async () => {
    tables.subscription_events.push(
      checkoutEvent('sub_paid', 'team', 2),
      checkoutEvent('sub_abandoned', 'solo_pro', 1)
    );
    mockRazorpay({
      sub_paid: razorpaySubscription({ id: 'sub_paid' }),
      sub_abandoned: razorpaySubscription({
        id: 'sub_abandoned',
        status: 'created',
        paid_count: 0,
      }),
    });
    expect(await confirmPaidCheckout(admin(), 'acc-1')).toBe('team');
  });

  it('never revives the subscription the account already moved off', async () => {
    tables.subscriptions.push({
      account_id: 'acc-1',
      plan: 'starter',
      status: 'active',
      razorpay_subscription_id: 'sub_new',
    });
    tables.subscription_events.push(checkoutEvent('sub_new'));
    const fetchMock = mockRazorpay({ sub_new: razorpaySubscription() });
    expect(await confirmPaidCheckout(admin(), 'acc-1')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores other accounts and asks Razorpay nothing without a checkout', async () => {
    tables.subscription_events.push({
      ...checkoutEvent('sub_new'),
      account_id: 'acc-2',
    });
    const fetchMock = mockRazorpay({ sub_new: razorpaySubscription() });
    expect(await confirmPaidCheckout(admin(), 'acc-1')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('[BIL-002] only the server writes a subscription', () => {
  const dir = join(process.cwd(), 'supabase/migrations');
  const FILE = '20261227045243_subscriptions_server_writes_only.sql';
  const sql = readFileSync(join(dir, FILE), 'utf8');

  it.each(['subscriptions', 'subscription_events'])(
    'takes client writes off %s',
    (table) => {
      expect(sql).toMatch(
        new RegExp(
          `REVOKE INSERT, UPDATE, DELETE, TRUNCATE\\s+ON public\\.${table} FROM anon, authenticated;`
        )
      );
    }
  );

  it('is not undone by a later migration', () => {
    const later = readdirSync(dir).filter(
      (f) => f.endsWith('.sql') && /^\d{14}_/.test(f) && f > FILE
    );
    for (const file of later) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(
        /GRANT[^;]*\b(ALL|INSERT|UPDATE|DELETE)\b[^;]*ON (TABLE )?(public\.)?subscription(s|_events)\b[^;]*TO[^;]*\b(anon|authenticated)\b/i
      );
    }
  });
});
