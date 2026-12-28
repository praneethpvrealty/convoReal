import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { fakeRazorpay, type Fault } from '@/test/fake-razorpay';
import { memorySupabase } from '@/test/memory-supabase';
import { workspaceDeletionDatabase } from '@/test/workspace-deletion-database';
import {
  assertSubscriptionsCanBeCancelled,
  cancelQueuedSubscriptions,
} from './deleted-workspace-subscriptions';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;

const START = new Date('2026-12-27T10:00:00.000Z');
const minutesLater = (minutes: number) =>
  vi.setSystemTime(new Date(Date.now() + minutes * 60_000));

const database = () => workspaceDeletionDatabase(tables) as never;
const check = () => assertSubscriptionsCanBeCancelled(database(), 'acc-1');
const run = (accountId?: string) =>
  cancelQueuedSubscriptions(database(), accountId);

function razorpay(options: Parameters<typeof fakeRazorpaySubscriptions>[0]) {
  const fake = fakeRazorpaySubscriptions(options);
  vi.stubGlobal('fetch', fake.fetchMock);
  return fake;
}

const plan = (id: string | null): Row => ({
  account_id: 'acc-1',
  plan: 'team',
  razorpay_subscription_id: id,
});

const checkout = (id: string | null, accountId = 'acc-1'): Row => ({
  account_id: accountId,
  event_type: 'subscription_created',
  razorpay_event_id: id,
});

const queued = (id: string, extra: Row = {}): Row => ({
  id: `row-${id}`,
  account_id: 'acc-1',
  razorpay_subscription_id: id,
  ends_at: null,
  attempts: 0,
  next_attempt_at: START.toISOString(),
  last_error: null,
  stuck: false,
  ...extra,
});

const queue = () => tables.subscription_cancellations;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  tables = {
    accounts: [{ id: 'acc-1' }],
    subscriptions: [],
    subscription_events: [],
    subscription_cancellations: [],
  };
  stubRazorpayKeys();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[BIL-006] checking a workspace’s subscriptions before deletion', () => {
  it('asks about the plan and every checkout, and cancels none of them', async () => {
    tables.subscriptions = [plan('sub_new')];
    tables.subscription_events = [
      checkout('sub_old'),
      checkout('sub_new'),
      checkout('sub_other_account', 'acc-2'),
    ];
    const { fetchMock, cancelled } = razorpay({
      statuses: { sub_new: 'active', sub_old: 'cancelled' },
    });

    await check();

    expect(fetchMock.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual([
      'sub_new',
      'sub_old',
    ]);
    expect(cancelled).toEqual([]);
  });

  it.each([
    ['no subscription row', []],
    ['a plan set by hand', [plan(null)]],
    ['a plan activated without Razorpay keys', [plan('sub_mock_ab12')]],
  ])('never calls Razorpay for %s', async (_label, subscriptions) => {
    vi.unstubAllEnvs();
    tables.subscriptions = subscriptions;
    tables.subscription_events = [checkout(null)];
    const { fetchMock } = razorpay({ statuses: {} });

    await check();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['unreachable', 'down'] as const)(
    'stops with a message to try again when Razorpay is %s',
    async (fault) => {
      tables.subscriptions = [plan('sub_1')];
      razorpay({ statuses: { sub_1: 'active' }, faults: { GET: fault } });

      await expect(check()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(
          /could not be reached.*Nothing was deleted/
        ),
      });
    }
  );

  it('stops when Razorpay does not know the subscription', async () => {
    tables.subscriptions = [plan('sub_1')];
    razorpay({ statuses: {} });

    await expect(check()).rejects.toMatchObject({
      status: 502,
      message: expect.stringMatching(/did not recognise.*Nothing was deleted/),
    });
  });

  it('stops, naming the server’s billing setup, when the keys are gone', async () => {
    vi.unstubAllEnvs();
    tables.subscriptions = [plan('sub_1')];
    const { fetchMock } = razorpay({ statuses: { sub_1: 'active' } });

    await expect(check()).rejects.toMatchObject({
      status: 503,
      message: expect.stringMatching(
        /billing is not set up on this server.*Nothing was deleted/
      ),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops when the lookup fails, as it does until the migration is applied', async () => {
    await expect(
      assertSubscriptionsCanBeCancelled(memorySupabase({}) as never, 'acc-1')
    ).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining('Nothing was deleted'),
    });
  });
});

describe('[BIL-006] cancelling what a deleted workspace left behind', () => {
  it.each([
    'active',
    'authenticated',
    'pending',
    'halted',
    'paused',
    'created',
  ])(
    'cancels a subscription that is %s at once, not at the cycle end',
    async (status) => {
      queue().push(queued('sub_1'));
      const { cancelled } = razorpay({ statuses: { sub_1: status } });

      expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });

      expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: false }]);
      expect(queue()).toEqual([]);
    }
  );

  it.each(['cancelled', 'completed', 'expired'])(
    'sends no cancel for one that is already %s, and forgets it',
    async (status) => {
      queue().push(queued('sub_1'));
      const { cancelled } = razorpay({ statuses: { sub_1: status } });

      expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });

      expect(cancelled).toEqual([]);
      expect(queue()).toEqual([]);
    }
  );

  it('handles only the named workspace right after its deletion', async () => {
    queue().push(queued('sub_1'), queued('sub_other', { account_id: 'acc-2' }));
    const { cancelled } = razorpay({
      statuses: { sub_1: 'active', sub_other: 'active' },
    });

    await run('acc-1');

    expect(cancelled.map(({ id }) => id)).toEqual(['sub_1']);
    expect(queue()).toHaveLength(1);
  });

  it('cancels right after the deletion even when the database clock is ahead', async () => {
    const ahead = new Date(START.getTime() + 500).toISOString();
    queue().push(queued('sub_1', { next_attempt_at: ahead }));
    razorpay({ statuses: { sub_1: 'active' } });

    expect(await run()).toMatchObject({ ended: 0 });
    expect(await run('acc-1')).toMatchObject({ ended: 1 });
  });

  it('does not let one failing subscription hold back another', async () => {
    queue().push(queued('sub_unknown'), queued('sub_1'));
    const { cancelled } = razorpay({ statuses: { sub_1: 'active' } });

    expect(await run()).toEqual({ ended: 1, pending: 1, stuck: 0 });

    expect(cancelled.map(({ id }) => id)).toEqual(['sub_1']);
    expect(queue()).toMatchObject([
      { razorpay_subscription_id: 'sub_unknown', attempts: 1 },
    ]);
  });

  it.each(['unreachable', 'down', 'refused'] as const)(
    'keeps the subscription queued and names it when the cancel is %s, then finishes',
    async (fault) => {
      queue().push(queued('sub_1'));
      const faults: { POST?: typeof fault } = { POST: fault };
      const { cancelled } = razorpay({ statuses: { sub_1: 'active' }, faults });

      expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 0 });
      expect(queue()).toMatchObject([
        { attempts: 1, last_error: expect.any(String) },
      ]);
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(/sub_1 of deleted account acc-1.*still charge/)
      );

      delete faults.POST;
      expect(await run()).toEqual({ ended: 0, pending: 0, stuck: 0 });
      minutesLater(10);
      expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });
      expect(cancelled).toHaveLength(1);
      expect(queue()).toEqual([]);
    }
  );

  it('finds a cancel done when it timed out after Razorpay carried it out', async () => {
    queue().push(queued('sub_1'));
    const { cancelled } = razorpay({
      statuses: { sub_1: 'active' },
      faults: { POST: 'lost' },
    });

    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 0 });
    minutesLater(10);
    expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });

    expect(cancelled).toHaveLength(1);
    expect(queue()).toEqual([]);
  });

  it('does not take an accepted cancel as done until the subscription has ended', async () => {
    queue().push(queued('sub_1'));
    const { statuses } = razorpay({
      statuses: { sub_1: 'active' },
      faults: { POST: 'late' },
    });

    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 0 });
    expect(queue()).toMatchObject([
      { last_error: 'Razorpay still reports it as active' },
    ]);

    statuses.sub_1 = 'cancelled';
    minutesLater(10);
    expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });
  });

  it('follows a plan its owner had already cancelled without an alarm until it is overdue', async () => {
    queue().push(
      queued('sub_1', { attempts: 9, ends_at: '2027-01-10T00:00:00.000Z' })
    );
    const { statuses } = razorpay({
      statuses: { sub_1: 'active' },
      endingWithCycle: ['sub_1'],
    });

    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 0 });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalledWith(
      expect.stringContaining('can still charge')
    );

    vi.setSystemTime(new Date('2027-01-11T01:00:00.000Z'));
    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 1 });

    statuses.sub_1 = 'cancelled';
    minutesLater(24 * 60);
    expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });
    expect(queue()).toEqual([]);
  });

  it('catches an unpaid checkout that is paid after a refused cancel', async () => {
    queue().push(queued('sub_unpaid', { attempts: 9 }));
    const faults: { POST?: 'refused' } = { POST: 'refused' };
    const { statuses, cancelled } = razorpay({
      statuses: { sub_unpaid: 'created' },
      faults,
    });
    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 0 });

    statuses.sub_unpaid = 'active';
    delete faults.POST;
    minutesLater(24 * 60);

    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
  });

  it('keeps following an unpaid checkout for as long as its link can be paid', async () => {
    queue().push(queued('sub_unpaid'));
    const faults: { POST?: 'refused' } = { POST: 'refused' };
    const { statuses, cancelled } = razorpay({
      statuses: { sub_unpaid: 'created' },
      faults,
    });

    minutesLater(400 * 24 * 60);
    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 0 });

    statuses.sub_unpaid = 'active';
    delete faults.POST;
    minutesLater(24 * 60);
    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
  });

  it('settles once someone cancels it in the Razorpay dashboard', async () => {
    queue().push(queued('sub_1', { attempts: 9 }));
    const { cancelled } = razorpay({
      statuses: { sub_1: 'cancelled' },
      faults: { POST: 'refused' },
    });

    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toEqual([]);
    expect(queue()).toEqual([]);
  });

  it('never gives up: it slows to once a day and reports it as stuck', async () => {
    queue().push(queued('sub_1'));
    razorpay({ statuses: { sub_1: 'active' }, faults: { POST: 'refused' } });

    const outcomes: string[] = [];
    const waits: number[] = [];
    for (let attempt = 0; attempt < 12; attempt++) {
      const { stuck } = await run();
      outcomes.push(stuck ? 'stuck' : 'pending');
      const next = Date.parse(String(queue()[0].next_attempt_at));
      waits.push((next - Date.now()) / 60_000);
      vi.setSystemTime(next);
    }

    expect(outcomes).toEqual([
      ...Array(4).fill('pending'),
      ...Array(8).fill('stuck'),
    ]);
    expect(waits).toEqual([
      10, 20, 40, 80, 160, 320, 640, 1280, 1440, 1440, 1440, 1440,
    ]);
    expect(queue()).toHaveLength(1);
  });

  it('reports a stuck one on every run until it is settled, not only when it is tried', async () => {
    queue().push(queued('sub_1', { attempts: 4 }));
    const { statuses, fetchMock } = razorpay({
      statuses: { sub_1: 'active' },
      faults: { POST: 'refused' },
    });
    expect(await run()).toEqual({ ended: 0, pending: 1, stuck: 1 });

    fetchMock.mockClear();
    minutesLater(15);
    expect(await run()).toEqual({ ended: 0, pending: 0, stuck: 1 });
    expect(fetchMock).not.toHaveBeenCalled();

    statuses.sub_1 = 'cancelled';
    minutesLater(24 * 60);
    expect(await run()).toEqual({ ended: 1, pending: 0, stuck: 0 });
  });

  it.each([
    ['cannot be claimed', 1, 0],
    ['cannot record a failure', 2, 1],
  ])(
    'fails the run when the queue %s',
    async (_label, failingUpdate, cancelsSent) => {
      queue().push(queued('sub_1'));
      const { fetchMock } = razorpay({
        statuses: { sub_1: 'active' },
        faults: { POST: 'refused' },
      });
      let updates = 0;
      const down = {
        eq: () => down,
        select: () => down,
        maybeSingle: async () => ({ data: null, error: { message: 'down' } }),
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: null, error: { message: 'down' } }),
      };
      const db = memorySupabase(tables);
      const flaky = {
        from: (table: string) => {
          const query = db.from(table);
          return {
            ...query,
            update: (values: Record<string, unknown>) =>
              ++updates === failingUpdate ? down : query.update(values),
          };
        },
      };

      await expect(cancelQueuedSubscriptions(flaky as never)).rejects.toThrow(
        'the queue was not updated'
      );
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
      ).toHaveLength(cancelsSent);
      expect(queue()).toHaveLength(1);
    }
  );

  it('waits at most eight seconds for each answer from Razorpay', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    queue().push(queued('sub_1'));
    razorpay({ statuses: { sub_1: 'active' } });

    await run();
    expect(timeout.mock.calls).toEqual([[8000], [8000], [8000]]);
  });

  it('stays queued while the server has no Razorpay keys', async () => {
    vi.unstubAllEnvs();
    queue().push(queued('sub_1'));
    const { fetchMock } = razorpay({ statuses: { sub_1: 'active' } });

    expect(await run()).toMatchObject({ pending: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(queue()).toHaveLength(1);
  });

  it('reports a queue that cannot be read', async () => {
    const failing = {
      select: () => failing,
      lte: () => failing,
      order: () => failing,
      limit: async () => ({ data: null, error: { message: 'down' } }),
    };
    await expect(
      cancelQueuedSubscriptions({ from: () => failing } as never)
    ).rejects.toThrow('down');
  });
});

describe('[BIL-006] a deleted workspace that had a plan change scheduled', () => {
  const CANCEL = 'POST /cancel';
  const WITHDRAW = 'POST /cancel_scheduled_changes';

  function scheduled(overrides: Parameters<typeof fakeRazorpay>[0] = {}) {
    tables.subscription_cancellations = [queued('sub_live')];
    const fake = fakeRazorpay({ scheduledPlanId: 'plan_solo', ...overrides });
    vi.stubGlobal('fetch', fake.fetchMock);
    const sent = (action: string) =>
      fake.fetchMock.mock.calls.filter(([url]) => url.endsWith(action)).length;
    return { ...fake, sent };
  }

  it.each([true, false])(
    'withdraws the change and cancels in the same attempt (Razorpay reports it: %s)',
    async (reportsScheduledChanges) => {
      const { nextCharge, sent } = scheduled({ reportsScheduledChanges });

      await expect(run('acc-1')).resolves.toMatchObject({
        ended: 1,
        pending: 0,
      });

      expect(nextCharge()).toBeNull();
      expect(queue()).toEqual([]);
      expect(sent('/cancel')).toBe(2);
      expect(sent('/cancel_scheduled_changes')).toBe(1);
    }
  );

  it('cancels at once when the change is not in the way', async () => {
    const { nextCharge, sent } = scheduled({ scheduledPlanId: null });

    await run('acc-1');

    expect(nextCharge()).toBeNull();
    expect(sent('/cancel')).toBe(1);
    expect(sent('/cancel_scheduled_changes')).toBe(0);
  });

  it('withdraws nothing when a cancel is refused and no change is scheduled', async () => {
    const { sent } = scheduled({
      scheduledPlanId: null,
      faults: [{ on: CANCEL, kind: 'refused' }],
    });

    await expect(run('acc-1')).resolves.toMatchObject({ pending: 1 });

    expect(sent('/cancel')).toBe(1);
    expect(sent('/cancel_scheduled_changes')).toBe(0);
  });

  it('cancels even when the withdrawal worked and its answer was lost', async () => {
    const { nextCharge } = scheduled({
      faults: [{ on: WITHDRAW, applied: true }],
    });

    await expect(run('acc-1')).resolves.toMatchObject({ ended: 1 });

    expect(nextCharge()).toBeNull();
  });

  it.each<[string, Fault[], string]>([
    [
      'the withdrawal is refused',
      [{ on: WITHDRAW, kind: 'refused' }],
      'plan_solo',
    ],
    ['the withdrawal gets no answer', [{ on: WITHDRAW }], 'plan_solo'],
    [
      'the cancel is refused again',
      [
        { on: CANCEL, kind: 'refused' },
        { on: CANCEL, kind: 'refused' },
      ],
      'plan_team',
    ],
    [
      'the second cancel gets no answer',
      [{ on: CANCEL, kind: 'refused' }, { on: CANCEL }],
      'plan_team',
    ],
  ])(
    'stays queued and is cancelled ten minutes later when %s',
    async (_label, faults, meanwhile) => {
      const { nextCharge } = scheduled({ faults });

      await expect(run('acc-1')).resolves.toMatchObject({
        ended: 0,
        pending: 1,
      });
      expect(nextCharge()).toBe(meanwhile);
      expect(queue()).toHaveLength(1);

      minutesLater(10);
      await expect(run()).resolves.toMatchObject({ ended: 1, pending: 0 });
      expect(nextCharge()).toBeNull();
      expect(queue()).toEqual([]);
    }
  );

  it('catches a change the owner scheduled just as the cancel was sent', async () => {
    const fake = scheduled({ scheduledPlanId: null });
    let landed = false;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (url.endsWith('/cancel') && !landed) {
        landed = true;
        fake.subscription.scheduledPlanId = 'plan_solo';
      }
      return fake.fetchMock(url, init);
    });

    await expect(run('acc-1')).resolves.toMatchObject({ pending: 1 });
    minutesLater(10);
    await expect(run()).resolves.toMatchObject({ ended: 1 });

    expect(fake.nextCharge()).toBeNull();
  });
});

describe('[BIL-006] a cancellation interrupted or attempted twice', () => {
  const crash = () => new Promise<never>(() => undefined);

  it('picks up a deletion whose process died before it cancelled anything', async () => {
    tables.subscriptions = [plan('sub_1')];
    await workspaceDeletionDatabase(tables)
      .from('accounts')
      .delete()
      .eq('id', 'acc-1');
    expect(tables.subscriptions).toEqual([]);
    const { cancelled } = razorpay({ statuses: { sub_1: 'active' } });

    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
  });

  it('retries when the process died with the cancel unsent', async () => {
    queue().push(queued('sub_1'));
    vi.stubGlobal('fetch', vi.fn(crash));
    void run();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());

    const { cancelled } = razorpay({ statuses: { sub_1: 'active' } });
    expect(await run()).toEqual({ ended: 0, pending: 0, stuck: 0 });
    minutesLater(10);
    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
  });

  it('sends no second cancel when the process died after Razorpay took the first', async () => {
    queue().push(queued('sub_1'));
    const { cancelled, statuses, fetchMock } = razorpay({
      statuses: { sub_1: 'active' },
    });
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      const response = await answer(url, init);
      return init?.method === 'POST' ? crash() : response;
    });
    void run();
    await vi.waitFor(() => expect(statuses.sub_1).toBe('cancelled'));
    expect(queue()).toHaveLength(1);

    fetchMock.mockImplementation(answer);
    minutesLater(10);
    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
    expect(queue()).toEqual([]);
  });

  it('settles on the next run when the finished row could not be removed', async () => {
    queue().push(queued('sub_1'));
    const { cancelled } = razorpay({ statuses: { sub_1: 'active' } });
    const db = memorySupabase(tables);
    const failsToDelete = {
      from: (table: string) => ({
        ...db.from(table),
        delete: () => ({
          eq: async () => ({ error: { message: 'connection lost' } }),
        }),
      }),
    };

    expect(
      await cancelQueuedSubscriptions(failsToDelete as never)
    ).toMatchObject({ ended: 0, pending: 1 });
    expect(queue()).toHaveLength(1);

    minutesLater(10);
    expect(await run()).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
  });

  it('cancels once when the request and the cron run at the same moment', async () => {
    queue().push(queued('sub_1'), queued('sub_2'));
    const { cancelled } = razorpay({
      statuses: { sub_1: 'active', sub_2: 'active' },
    });

    const [first, second] = await Promise.all([run('acc-1'), run()]);

    expect(first.ended + second.ended).toBe(2);
    expect(cancelled.map(({ id }) => id).sort()).toEqual(['sub_1', 'sub_2']);
    expect(queue()).toEqual([]);
  });

  it('settles when a slow attempt and its retry both reach Razorpay', async () => {
    queue().push(queued('sub_1'));
    const { fetchMock, cancelled } = razorpay({
      statuses: { sub_1: 'active' },
    });
    const answer = fetchMock.getMockImplementation()!;
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') await held;
      return answer(url, init);
    });
    const posts = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');

    const slow = run();
    await vi.waitFor(() => expect(posts()).toHaveLength(1));
    minutesLater(10);
    const retry = run();
    await vi.waitFor(() => expect(posts()).toHaveLength(2));
    release();

    expect(await slow).toMatchObject({ ended: 1 });
    expect(await retry).toMatchObject({ ended: 1 });
    expect(cancelled).toHaveLength(1);
    expect(queue()).toEqual([]);
  });
});
