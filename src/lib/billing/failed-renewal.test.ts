import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { memorySupabase } from '@/test/memory-supabase';

const notify = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/notifications/create', () => ({ createNotification: notify }));

import {
  checkOverdueRenewals,
  recordFailedRenewal,
  type RenewingSubscription,
} from './failed-renewal';

type Row = Record<string, unknown>;
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();

let tables: Record<string, Row[]>;
let statuses: Record<string, string>;
const admin = () => memorySupabase(tables) as never;
const row = (n = 0) => tables.subscriptions[n];
const record = () =>
  recordFailedRenewal(
    admin(),
    structuredClone(row()) as unknown as RenewingSubscription
  );

function subscription(n: number, overrides: Row = {}): Row {
  return {
    account_id: `acc-${n}`,
    plan: 'team',
    status: 'active',
    razorpay_subscription_id: `sub_${n}`,
    current_period_end: iso(-2),
    ...overrides,
  };
}

function connect(
  options: Partial<Parameters<typeof fakeRazorpaySubscriptions>[0]> = {}
) {
  const fake = fakeRazorpaySubscriptions({ statuses, ...options });
  vi.stubGlobal('fetch', fake.fetchMock);
  return fake.fetchMock;
}

beforeEach(() => {
  stubRazorpayKeys();
  notify.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  statuses = { sub_1: 'halted' };
  tables = {
    subscriptions: [subscription(1)],
    subscription_events: [],
    accounts: [{ id: 'acc-1', owner_user_id: 'owner-1' }],
    account_plan_limits: [
      { account_id: 'acc-1', effective_period_end: iso(-2) },
    ],
  };
  connect();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[BIL-007] recording a failed renewal', () => {
  it('keeps the plan until a service credit runs out', async () => {
    tables.account_plan_limits[0].effective_period_end = iso(3);
    expect(await record()).toBe('grace_period');
    expect(row().plan).toBe('team');

    tables.account_plan_limits[0].effective_period_end = iso(-2);
    expect(await record()).toBe('past_due');
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['after the paid period ended is kept', -1, 'active'],
    ['before that ends with the payments', -20, 'past_due'],
  ])('a plan an admin set %s', async (_name, day, expected) => {
    tables.subscription_events = [
      {
        account_id: 'acc-1',
        event_type: 'admin_override',
        created_at: iso(day),
      },
    ];
    await record();
    expect(row().status).toBe(expected);
  });

  it('ends the plan of an account with no recorded period too', async () => {
    row().current_period_end = null;
    tables.account_plan_limits[0].effective_period_end = null;
    expect(await record()).toBe('past_due');
    expect(row()).toMatchObject({ plan: 'starter', status: 'past_due' });
  });

  it('keeps a plan an admin set on an account with no recorded period', async () => {
    row().current_period_end = null;
    tables.account_plan_limits[0].effective_period_end = null;
    tables.subscription_events = [
      {
        account_id: 'acc-1',
        event_type: 'admin_override',
        created_at: iso(-20),
      },
    ];
    expect(await record()).toBe('active');
    expect(row()).toMatchObject({ plan: 'team', status: 'active' });
  });

  it('changes nothing when the payment lands while Razorpay is being asked', async () => {
    const seen = structuredClone(row()) as unknown as RenewingSubscription;
    row().current_period_end = iso(28);
    expect(await recordFailedRenewal(admin(), seen)).toBe('active');
    expect(row().status).toBe('active');
    expect(tables.subscription_events).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('keeps a plan an admin sets while Razorpay is being asked', async () => {
    const seen = structuredClone(row()) as unknown as RenewingSubscription;
    row().plan = 'agency';
    expect(await recordFailedRenewal(admin(), seen)).toBe('active');
    expect(row()).toMatchObject({ plan: 'agency', status: 'active' });
    expect(notify).not.toHaveBeenCalled();
  });

  it.each([
    ['cancelled', { status: 'canceled' }],
    ['already ended', { status: 'past_due' }],
    ['already Starter', { plan: 'starter' }],
  ])('leaves a plan that is %s alone', async (_name, overrides) => {
    tables.subscriptions = [subscription(1, overrides)];
    const before = structuredClone(tables);
    const fetchMock = connect();
    await record();
    expect(tables).toEqual(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is recorded even when nobody can be told', async () => {
    tables.accounts = [];
    expect(await record()).toBe('past_due');
    expect(row().status).toBe('past_due');
  });
});

describe('[BIL-007] a failure Razorpay never told us about', () => {
  it('is found from the period that ended with no charge', async () => {
    statuses = {
      sub_1: 'halted',
      sub_2: 'pending',
      sub_3: 'active',
      sub_4: 'halted',
      sub_5: 'halted',
    };
    tables.subscriptions = [
      subscription(1, { status: 'grace_period' }),
      subscription(2),
      subscription(3),
      subscription(4, { current_period_end: iso(-0.5) }),
      subscription(5, { plan: 'starter' }),
      subscription(6, { razorpay_subscription_id: 'sub_mock_6' }),
      subscription(7, { razorpay_subscription_id: null }),
      subscription(8, { status: 'canceled' }),
    ];
    const fetchMock = connect();
    expect(await checkOverdueRenewals(admin())).toEqual({
      checked: 3,
      changed: 2,
      failed: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(tables.subscriptions.map((s) => s.status)).toEqual([
      'past_due',
      'grace_period',
      'active',
      'active',
      'active',
      'active',
      'active',
      'canceled',
    ]);
  });

  it('is found however many newer plans never change', async () => {
    const newer = Array.from({ length: 45 }, (_, i) =>
      subscription(i + 1, { updated_at: iso(-3), current_period_end: iso(-2) })
    );
    statuses = Object.fromEntries(
      newer.map((s) => [s.razorpay_subscription_id, 'active'])
    );
    statuses.sub_99 = 'halted';
    tables.subscriptions = [
      ...newer,
      subscription(99, { updated_at: iso(-3), current_period_end: iso(-60) }),
    ];
    connect();
    for (let run = 0; run < 3; run++) await checkOverdueRenewals(admin());
    expect(row(45).status).toBe('past_due');
  });

  it('reports one it could not check and still does the others', async () => {
    statuses = { sub_2: 'halted' };
    tables.subscriptions = [subscription(1), subscription(2)];
    connect();
    expect(await checkOverdueRenewals(admin())).toEqual({
      checked: 2,
      changed: 1,
      failed: 1,
    });
    expect(row(0).status).toBe('active');
    expect(row(1).status).toBe('past_due');
  });
});
