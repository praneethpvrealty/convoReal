import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { fakeRazorpay } from '@/test/fake-razorpay';
import { memorySupabase } from '@/test/memory-supabase';
import { cancelSubscriptionsBeforeDeletion } from './cancel-before-deletion';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;

const run = () =>
  cancelSubscriptionsBeforeDeletion(memorySupabase(tables) as never, 'acc-1');

function razorpay(options: Parameters<typeof fakeRazorpaySubscriptions>[0]) {
  const fake = fakeRazorpaySubscriptions(options);
  vi.stubGlobal('fetch', fake.fetchMock);
  return fake;
}

const plan = (id: string | null, extra: Row = {}): Row => ({
  account_id: 'acc-1',
  plan: 'team',
  status: 'active',
  razorpay_subscription_id: id,
  canceled_at: null,
  ...extra,
});

const checkout = (id: string | null, accountId = 'acc-1'): Row => ({
  account_id: accountId,
  event_type: 'subscription_created',
  razorpay_event_id: id,
});

beforeEach(() => {
  tables = { subscriptions: [], subscription_events: [] };
  stubRazorpayKeys();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[BIL-006] cancelling a workspace’s subscriptions before deletion', () => {
  it.each(['active', 'authenticated', 'pending', 'halted', 'paused'])(
    'cancels a subscription that is %s at once, not at the cycle end',
    async (status) => {
      tables.subscriptions = [plan('sub_1')];
      const { cancelled } = razorpay({ statuses: { sub_1: status } });

      await run();

      expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: false }]);
    }
  );

  it('also cancels one an upgrade replaced and a checkout nobody paid yet', async () => {
    tables.subscriptions = [plan('sub_new')];
    tables.subscription_events = [
      checkout('sub_old'),
      checkout('sub_new'),
      checkout('sub_unpaid'),
      checkout('sub_other_account', 'acc-2'),
      { ...checkout('evt_1'), event_type: 'payment_succeeded' },
    ];
    const { cancelled } = razorpay({
      statuses: {
        sub_old: 'active',
        sub_new: 'active',
        sub_unpaid: 'created',
        sub_other_account: 'active',
      },
    });

    await run();

    expect(cancelled.map(({ id }) => id).sort()).toEqual([
      'sub_new',
      'sub_old',
      'sub_unpaid',
    ]);
  });

  it.each(['cancelled', 'completed', 'expired'])(
    'leaves a subscription that is already %s alone',
    async (status) => {
      tables.subscriptions = [plan('sub_1')];
      const { cancelled } = razorpay({ statuses: { sub_1: status } });

      await run();

      expect(cancelled).toEqual([]);
    }
  );

  it.each([
    ['no subscription row', []],
    ['a plan set by hand', [plan(null)]],
    ['a plan activated without Razorpay keys', [plan('sub_mock_ab12')]],
  ])('never calls Razorpay for %s', async (_label, subscriptions) => {
    vi.unstubAllEnvs();
    tables.subscriptions = subscriptions;
    tables.subscription_events = [checkout(null)];
    const { fetchMock } = razorpay({ statuses: {} });

    await run();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['cannot be reached for the status', { GET: 'unreachable' }],
    ['cannot be reached for the cancel', { POST: 'unreachable' }],
    ['is down', { GET: 'down' }],
  ] as const)(
    'stops with a message to try again when Razorpay %s',
    async (_label, faults) => {
      tables.subscriptions = [plan('sub_1')];
      razorpay({ statuses: { sub_1: 'active' }, faults });

      await expect(run()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(
          /could not be reached.*Nothing was deleted/
        ),
      });
    }
  );

  it.each([
    ['refuses the cancel', { sub_1: 'active' }, { POST: 'refused' }],
    ['does not know the subscription', {}, {}],
  ] as const)('stops when Razorpay %s', async (_label, statuses, faults) => {
    tables.subscriptions = [plan('sub_1')];
    razorpay({ statuses: { ...statuses }, faults });

    await expect(run()).rejects.toMatchObject({
      status: 502,
      message: expect.stringMatching(/did not cancel.*Nothing was deleted/),
    });
  });

  it('cancels nothing while the status of any subscription is unknown', async () => {
    tables.subscriptions = [plan('sub_1')];
    tables.subscription_events = [checkout('sub_unknown')];
    const { cancelled } = razorpay({ statuses: { sub_1: 'active' } });

    await expect(run()).rejects.toMatchObject({ status: 502 });
    expect(cancelled).toEqual([]);
  });

  it('stops, naming the server’s billing setup, when the keys are gone', async () => {
    vi.unstubAllEnvs();
    tables.subscriptions = [plan('sub_1')];
    const { fetchMock } = razorpay({ statuses: { sub_1: 'active' } });

    await expect(run()).rejects.toMatchObject({
      status: 503,
      message: expect.stringMatching(
        /billing is not set up on this server.*Nothing was deleted/
      ),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops when the subscription cannot be read from the database', async () => {
    const failing = {
      select: () => failing,
      eq: () => failing,
      not: async () => ({ data: null, error: { message: 'down' } }),
      maybeSingle: async () => ({ data: null, error: { message: 'down' } }),
    };

    await expect(
      cancelSubscriptionsBeforeDeletion(
        { from: () => failing } as never,
        'acc-1'
      )
    ).rejects.toMatchObject({ status: 500 });
  });

  it('succeeds on the next attempt after the cancel went through unanswered', async () => {
    tables.subscriptions = [plan('sub_1')];
    const { statuses } = razorpay({
      statuses: { sub_1: 'active' },
      faults: { POST: 'unreachable' },
    });
    await expect(run()).rejects.toMatchObject({ status: 502 });

    statuses.sub_1 = 'cancelled';
    await expect(run()).resolves.toBeUndefined();
  });

  it('does not hold the deletion for a plan already ending with its cycle', async () => {
    tables.subscriptions = [
      plan('sub_1', {
        status: 'canceled',
        canceled_at: '2026-12-01T00:00:00Z',
      }),
    ];
    razorpay({ statuses: { sub_1: 'active' }, endingWithCycle: ['sub_1'] });

    await expect(run()).resolves.toBeUndefined();
  });

  describe('with a plan change scheduled', () => {
    const scheduled = (overrides: Parameters<typeof fakeRazorpay>[0] = {}) => {
      vi.stubEnv('RAZORPAY_PLAN_SOLO_PRO_MONTHLY', 'plan_solo');
      tables.subscriptions = [
        plan('sub_live', {
          billing_cycle: 'monthly',
          pending_plan: 'solo_pro',
          pending_plan_effective_at: '2027-01-20T00:00:00Z',
        }),
      ];
      const fake = fakeRazorpay({ scheduledPlanId: 'plan_solo', ...overrides });
      vi.stubGlobal('fetch', fake.fetchMock);
      return fake;
    };

    it('withdraws it when Razorpay will not cancel around it', async () => {
      const { subscription } = scheduled();
      await expect(run()).resolves.toBeUndefined();
      expect(subscription.status).toBe('cancelled');
    });

    it('puts it back when the cancel still fails', async () => {
      const { subscription, nextCharge } = scheduled({
        faults: [
          { on: 'POST /cancel', kind: 'refused' },
          { on: 'POST /cancel', kind: 'refused' },
        ],
      });
      await expect(run()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(/did not cancel\. Nothing was deleted/),
      });
      expect(subscription.status).toBe('active');
      expect(nextCharge()).toBe('plan_solo');
      expect(tables.subscriptions[0].pending_plan).toBe('solo_pro');
    });

    const CANCEL_REFUSED = { on: 'POST /cancel', kind: 'refused' as const };
    const WITHDRAW = 'POST /cancel_scheduled_changes';
    const CLAIM = {
      account_id: 'acc-1',
      event_type: 'plan_change_unconfirmed',
      razorpay_event_id: 'plan-change:acc-1',
    };
    const claimedAt = (secondsAgo: number) => ({
      ...CLAIM,
      created_at: new Date(Date.now() - secondsAgo * 1000).toISOString(),
    });

    it('leaves it alone while another plan change is unresolved', async () => {
      const { nextCharge, subscription } = scheduled();
      tables.subscription_events = [claimedAt(60)];
      await expect(run()).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(
          /in progress.*nothing was deleted.*five minutes/
        ),
      });
      expect(nextCharge()).toBe('plan_solo');
      expect(tables.subscriptions[0].pending_plan).toBe('solo_pro');
      expect(tables.subscription_events).toMatchObject([CLAIM]);

      tables.subscription_events = [claimedAt(301)];
      await expect(run()).resolves.toBeUndefined();
      expect(subscription.status).toBe('cancelled');
    });

    it('is not held up when Razorpay cancels without a withdrawal', async () => {
      const { subscription } = scheduled({ scheduledPlanId: null });
      tables.subscription_events = [claimedAt(60)];
      await expect(run()).resolves.toBeUndefined();
      expect(subscription.status).toBe('cancelled');
    });

    it('lets other plan changes in again after a failure it could undo', async () => {
      scheduled({ faults: [CANCEL_REFUSED, CANCEL_REFUSED] });
      await expect(run()).rejects.toMatchObject({ status: 502 });
      expect(tables.subscription_events).toEqual([]);
    });

    it('stops when the plan moved to a new subscription meanwhile', async () => {
      const { fetchMock, nextCharge } = scheduled();
      vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        if (url.endsWith('/cancel')) {
          tables.subscriptions[0].razorpay_subscription_id = 'sub_new';
        }
        return fetchMock(url, init);
      });
      await expect(run()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(/did not cancel\. Nothing was deleted/),
      });
      expect(nextCharge()).toBe('plan_solo');
    });

    it('says it was withdrawn when it cannot be put back', async () => {
      const { nextCharge } = scheduled({
        faults: [
          CANCEL_REFUSED,
          CANCEL_REFUSED,
          { on: 'PATCH', kind: 'refused' },
        ],
      });
      await expect(run()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(
          /nothing was deleted.*was withdrawn and could not be put back/
        ),
      });
      expect(nextCharge()).toBe('plan_team');
      expect(tables.subscriptions[0].pending_plan).toBeNull();
    });

    it.each([
      [
        'putting it back got no answer',
        [CANCEL_REFUSED, CANCEL_REFUSED, { on: 'PATCH' }],
        null,
      ],
      [
        'withdrawing it got no answer',
        [CANCEL_REFUSED, { on: WITHDRAW }],
        'solo_pro',
      ],
    ])(
      'says it may have been withdrawn, and holds other changes, when %s',
      async (_label, faults, pendingPlan) => {
        scheduled({ faults });
        await expect(run()).rejects.toMatchObject({
          status: 502,
          message: expect.stringMatching(
            /nothing was deleted.*may have been withdrawn.*five minutes/
          ),
        });
        expect(tables.subscriptions[0].pending_plan).toBe(pendingPlan);
        expect(tables.subscription_events).toMatchObject([CLAIM]);
      }
    );

    it('mentions no withdrawal when Razorpay refused to withdraw it', async () => {
      const { nextCharge } = scheduled({
        faults: [CANCEL_REFUSED, { on: WITHDRAW, kind: 'refused' }],
      });
      await expect(run()).rejects.toMatchObject({
        message: expect.not.stringMatching(/withdrawn/),
      });
      expect(nextCharge()).toBe('plan_solo');
    });

    it('does not claim the plan goes on when only the cancel’s answer was lost', async () => {
      const { subscription } = scheduled({
        faults: [CANCEL_REFUSED, { on: 'POST /cancel', applied: true }],
      });
      await expect(run()).rejects.toMatchObject({
        message: expect.stringMatching(
          /did not confirm.*nothing was deleted.*was withdrawn/
        ),
      });
      expect(subscription.status).toBe('cancelled');

      await expect(run()).resolves.toBeUndefined();
    });

    it('says so even when another subscription fails first', async () => {
      const { fetchMock } = scheduled({
        faults: [
          CANCEL_REFUSED,
          CANCEL_REFUSED,
          { on: 'PATCH', kind: 'refused' },
        ],
      });
      tables.subscription_events = [checkout('sub_old')];
      vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        if (!url.includes('sub_old')) return fetchMock(url, init);
        if (init.method !== 'GET') throw new TypeError('fetch failed');
        return Response.json({ id: 'sub_old', status: 'active' });
      });
      await expect(run()).rejects.toMatchObject({
        message: expect.stringMatching(/was withdrawn/),
      });
    });
  });

  it('does not hold the deletion for a checkout nobody paid, unless Razorpay is unreachable', async () => {
    tables.subscription_events = [checkout('sub_unpaid')];

    razorpay({
      statuses: { sub_unpaid: 'created' },
      faults: { POST: 'refused' },
    });
    await expect(run()).resolves.toBeUndefined();

    razorpay({
      statuses: { sub_unpaid: 'created' },
      faults: { POST: 'unreachable' },
    });
    await expect(run()).rejects.toMatchObject({ status: 502 });
  });
});
