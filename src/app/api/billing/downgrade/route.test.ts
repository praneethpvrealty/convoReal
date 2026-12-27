import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CYCLE_END, fakeRazorpay, type Fault } from '@/test/fake-razorpay';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(h.tables),
}));
vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<object>()),
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: memorySupabase(h.tables),
  }),
}));
vi.mock('@/lib/billing/gates', () => ({
  getPlanLimits: async () => ({
    plan: h.tables.subscriptions[0]?.plan ?? 'starter',
    billing_cycle: h.tables.subscriptions[0]?.billing_cycle ?? null,
  }),
}));
vi.mock('@/lib/credits/grant', () => ({
  grantSubscriptionCredits: async () => undefined,
}));
vi.mock('@/lib/credits/referral', () => ({
  processReferralConversion: async () => undefined,
}));

const downgrade = await import('./route');
const upgrade = await import('../upgrade/route');
const cancel = await import('../cancel/route');

const cycleEnd = new Date(CYCLE_END * 1000).toISOString();
let razorpay: ReturnType<typeof fakeRazorpay>;

const row = () => h.tables.subscriptions[0];
const events = () => h.tables.subscription_events.map((e) => e.event_type);
const request = (plan?: string) =>
  new Request('http://localhost', {
    method: 'POST',
    body: JSON.stringify({ plan }),
  }) as never;

function connect(overrides: Parameters<typeof fakeRazorpay>[0] = {}) {
  razorpay = fakeRazorpay(overrides);
  vi.stubGlobal('fetch', razorpay.fetchMock);
}

const sent = (method: string) =>
  razorpay.fetchMock.mock.calls.filter(([, init]) => init?.method === method)
    .length;

function subscribe(overrides: Row = {}) {
  h.tables = {
    subscriptions: [
      {
        account_id: 'acc-1',
        plan: 'team',
        status: 'active',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_live',
        razorpay_plan_id: 'plan_team',
        current_period_end: cycleEnd,
        pending_plan: null,
        pending_plan_effective_at: null,
        canceled_at: null,
        ...overrides,
      },
    ],
    subscription_events: [],
  };
}

beforeEach(() => {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
  vi.stubEnv('RAZORPAY_PLAN_SOLO_PRO_MONTHLY', 'plan_solo');
  vi.stubEnv('RAZORPAY_PLAN_TEAM_MONTHLY', 'plan_team');
  vi.stubEnv('RAZORPAY_PLAN_AGENCY_MONTHLY', 'plan_agency');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  subscribe();
  connect();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[BIL-005] a downgrade changes what Razorpay charges next', () => {
  it('charges the lower plan from the next cycle and keeps this one', async () => {
    const res = await downgrade.POST(request('solo_pro'));
    expect(res.status).toBe(200);
    expect(razorpay.nextCharge()).toBe('plan_solo');
    expect(razorpay.subscription.planId).toBe('plan_team');
    expect(row()).toMatchObject({
      plan: 'team',
      pending_plan: 'solo_pro',
      pending_plan_effective_at: cycleEnd,
    });
    expect(events()).toEqual(['downgrade_scheduled']);
  });

  it('charges nothing more after a move to Starter', async () => {
    expect((await downgrade.POST(request('starter'))).status).toBe(200);
    expect(razorpay.nextCharge()).toBeNull();
    expect(row()).toMatchObject({
      plan: 'team',
      status: 'active',
      pending_plan: 'starter',
      pending_plan_effective_at: cycleEnd,
    });
  });

  it('follows the cycle Razorpay is in when our copy is behind', async () => {
    subscribe({ current_period_end: '2020-01-01T00:00:00.000Z' });
    await downgrade.POST(request('solo_pro'));
    expect(row().pending_plan_effective_at).toBe(cycleEnd);
  });

  it('promises nothing when Razorpay refuses, and explains UPI', async () => {
    connect({ method: 'upi' });
    const res = await downgrade.POST(request('solo_pro'));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/UPI.*Switch to Starter/);
    expect(razorpay.nextCharge()).toBe('plan_team');
    expect(row().pending_plan).toBeNull();
    expect(events()).toEqual([]);

    expect((await downgrade.POST(request('starter'))).status).toBe(200);
    expect(razorpay.nextCharge()).toBeNull();
  });

  it('promises nothing when Razorpay cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      })
    );
    const res = await downgrade.POST(request('starter'));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/could not be reached/);
    expect(row().pending_plan).toBeNull();
  });

  it('replaces one scheduled change with another', async () => {
    subscribe({ plan: 'agency', razorpay_plan_id: 'plan_agency' });
    connect({ planId: 'plan_agency' });
    await downgrade.POST(request('team'));
    await downgrade.POST(request('solo_pro'));
    expect(razorpay.nextCharge()).toBe('plan_solo');
    expect(row().pending_plan).toBe('solo_pro');

    await downgrade.POST(request('starter'));
    expect(razorpay.nextCharge()).toBeNull();
    expect(razorpay.subscription.scheduledPlanId).toBeNull();
    expect(row().pending_plan).toBe('starter');
  });

  describe('when the change replacing a scheduled one fails', () => {
    const attempts = {
      'a move to Starter': () => downgrade.POST(request('starter')),
      'another paid plan': () => downgrade.POST(request('team')),
      'an upgrade': () => upgrade.POST(request('agency')),
      'a cancellation': () => cancel.POST(),
    };
    const schedule = async (name: string) => {
      const plan = name === 'an upgrade' ? 'team' : 'agency';
      subscribe({ plan, razorpay_plan_id: `plan_${plan}` });
      connect({ planId: `plan_${plan}` });
      await downgrade.POST(request('solo_pro'));
      return `plan_${plan}`;
    };
    const failing = (name: string) =>
      name === 'a move to Starter' || name === 'a cancellation'
        ? 'POST /cancel'
        : 'PATCH';

    it.each(Object.entries(attempts))(
      'keeps the earlier one (%s)',
      async (name, attempt) => {
        await schedule(name);
        const before = structuredClone(row());
        razorpay.subscription.faults = [{ on: failing(name) }];
        const res = await attempt();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toMatch(
          failing(name) === 'PATCH'
            ? /could not be reached/
            : /may or may not end/
        );
        expect(razorpay.nextCharge()).toBe('plan_solo');
        expect(row()).toEqual(before);
      }
    );

    it.each(Object.entries(attempts))(
      'says so when the earlier one is lost too (%s)',
      async (name, attempt) => {
        const current = await schedule(name);
        razorpay.subscription.faults = [{ on: failing(name) }, { on: 'PATCH' }];
        const res = await attempt();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toMatch(
          failing(name) === 'PATCH'
            ? /was withdrawn.*choose/
            : /did not confirm.*no longer shows.*choose/
        );
        expect(razorpay.nextCharge()).toBe(current);
        expect(row()).toMatchObject({ status: 'active', pending_plan: null });
      }
    );
  });

  it('refuses a plan that has no Razorpay price before touching anything', async () => {
    vi.stubEnv('RAZORPAY_PLAN_SOLO_PRO_MONTHLY', '');
    expect((await downgrade.POST(request('solo_pro'))).status).toBe(503);
    expect(razorpay.nextCharge()).toBe('plan_team');
    expect(row().pending_plan).toBeNull();
  });

  it.each([undefined, 'platinum', 'team', 'agency'])(
    'refuses %s from Team',
    async (plan) => {
      expect((await downgrade.POST(request(plan))).status).toBe(400);
      expect(razorpay.fetchMock).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['set by hand', { razorpay_subscription_id: null }, {}],
    ['started in the sandbox', { razorpay_subscription_id: 'sub_mock_1' }, {}],
    ['left from an ended subscription', {}, { status: 'cancelled' }],
    ['whose checkout was never paid', {}, { status: 'created' }],
  ])('schedules a plan %s without Razorpay', async (_name, sub, live) => {
    subscribe(sub);
    connect(live);
    expect((await downgrade.POST(request('starter'))).status).toBe(200);
    expect(row()).toMatchObject({
      plan: 'team',
      pending_plan: 'starter',
      pending_plan_effective_at: cycleEnd,
    });
  });
});

describe('[BIL-005] withdrawing a scheduled change', () => {
  it('goes back to charging the current plan', async () => {
    await downgrade.POST(request('solo_pro'));
    const res = await downgrade.DELETE();
    expect(res.status).toBe(200);
    expect(razorpay.nextCharge()).toBe('plan_team');
    expect(row()).toMatchObject({
      plan: 'team',
      pending_plan: null,
      pending_plan_effective_at: null,
    });
    expect(events()).toEqual(['downgrade_scheduled', 'downgrade_withdrawn']);
  });

  it('never claims to undo a cancellation Razorpay will carry out', async () => {
    await downgrade.POST(request('starter'));
    for (const res of [
      await downgrade.DELETE(),
      await downgrade.POST(request('solo_pro')),
      await upgrade.POST(request('agency')),
    ]) {
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/can't undo/);
    }
    expect(razorpay.nextCharge()).toBeNull();
    expect(row()).toMatchObject({ plan: 'team', pending_plan: 'starter' });
  });

  it('refuses once the subscription is cancelled', async () => {
    subscribe({
      status: 'canceled',
      pending_plan: 'solo_pro',
      pending_plan_effective_at: cycleEnd,
    });
    expect((await downgrade.DELETE()).status).toBe(409);
    expect(row().pending_plan).toBe('solo_pro');
  });

  it.each([
    ['cancelled', () => cancel.POST(), null],
    ['withdrawn', () => downgrade.DELETE(), 'plan_team'],
    ['upgraded', () => upgrade.POST(request('agency')), 'plan_agency'],
    ['sent again', () => downgrade.POST(request('starter')), null],
  ])(
    'lets a move to Starter saved without telling Razorpay be %s',
    async (_name, attempt, nextCharge) => {
      subscribe({
        pending_plan: 'starter',
        pending_plan_effective_at: cycleEnd,
      });
      expect((await attempt()).status).toBe(200);
      expect(razorpay.nextCharge()).toBe(nextCharge);
    }
  );

  it('undoes a move to Starter that Razorpay never knew about', async () => {
    subscribe({ razorpay_subscription_id: null });
    await downgrade.POST(request('starter'));
    expect((await downgrade.DELETE()).status).toBe(200);
    expect(row().pending_plan).toBeNull();
  });

  it('never sends a sandbox subscription to Razorpay', async () => {
    subscribe({ razorpay_subscription_id: 'sub_mock_1' });
    for (const attempt of [
      () => downgrade.POST(request('solo_pro')),
      () => downgrade.DELETE(),
      () => cancel.POST(),
    ]) {
      expect((await attempt()).status).toBe(200);
    }
    expect(razorpay.fetchMock).not.toHaveBeenCalled();
    expect(row()).toMatchObject({ status: 'canceled', pending_plan: null });
  });

  it('refuses once the change is due, or when there is none', async () => {
    expect((await downgrade.DELETE()).status).toBe(409);
    subscribe({
      pending_plan: 'solo_pro',
      pending_plan_effective_at: '2020-01-01T00:00:00.000Z',
    });
    expect((await downgrade.DELETE()).status).toBe(409);
    expect(row().pending_plan).toBe('solo_pro');
  });
});

describe('[BIL-005] other changes to a live subscription', () => {
  it('an upgrade drops the downgrade that was waiting', async () => {
    await downgrade.POST(request('solo_pro'));
    expect((await upgrade.POST(request('agency'))).status).toBe(200);
    expect(razorpay.subscription.planId).toBe('plan_agency');
    expect(razorpay.nextCharge()).toBe('plan_agency');
    expect(row()).toMatchObject({ plan: 'agency', pending_plan: null });
  });

  it('an upgrade Razorpay refuses leaves the plan alone', async () => {
    connect({ method: 'upi' });
    const res = await upgrade.POST(request('agency'));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/UPI/);
    expect(row().plan).toBe('team');
  });

  it('a cancellation is recorded only when Razorpay accepts it', async () => {
    connect({ endsWithCycle: true });
    expect((await cancel.POST()).status).toBe(502);
    expect(row().status).toBe('active');

    connect();
    await downgrade.POST(request('solo_pro'));
    expect((await cancel.POST()).status).toBe(200);
    expect(razorpay.nextCharge()).toBeNull();
    expect(row()).toMatchObject({ status: 'canceled', pending_plan: null });
  });
});

describe.each(['pending', 'halted'])(
  '[BIL-005] a subscription whose renewal failed (%s)',
  (status) => {
    const changes = {
      'a lower plan': () => downgrade.POST(request('solo_pro')),
      'a higher plan': () => upgrade.POST(request('agency')),
    };

    it.each(Object.entries(changes))(
      'refuses %s, saves nothing and says a payment is due',
      async (_name, attempt) => {
        connect({ status });
        const before = structuredClone(row());
        const res = await attempt();
        expect(res.status).toBe(409);
        expect((await res.json()).error).toMatch(/payment due/);
        expect(razorpay.nextCharge()).toBe('plan_team');
        expect(row()).toEqual(before);
        expect(events()).toEqual([]);
      }
    );

    it.each(Object.entries(changes))(
      'refuses %s without withdrawing the change Razorpay still holds',
      async (_name, attempt) => {
        connect({
          status,
          planId: 'plan_agency',
          scheduledPlanId: 'plan_team',
        });
        await attempt();
        expect(razorpay.nextCharge()).toBe('plan_team');
        expect(row().plan).toBe('team');
      }
    );

    it.each([
      ['moving to Starter', () => downgrade.POST(request('starter'))],
      ['cancelling', () => cancel.POST()],
    ])('still lets the owner stop paying by %s', async (_name, attempt) => {
      connect({ status });
      expect((await attempt()).status).toBe(200);
      expect(razorpay.nextCharge()).toBeNull();
    });
  }
);

describe('[BIL-005] a change already due that Razorpay has not made yet', () => {
  it.each([
    ['an upgrade', () => upgrade.POST(request('team')), 'PATCH'],
    ['a cancellation', () => cancel.POST(), 'POST /cancel'],
  ])('is put back when %s fails', async (_name, attempt, on) => {
    subscribe({ plan: 'solo_pro' });
    connect({
      planId: 'plan_agency',
      scheduledPlanId: 'plan_solo',
      faults: [{ on }],
    });
    expect((await attempt()).status).toBe(502);
    expect(razorpay.nextCharge()).toBe('plan_solo');
    expect(row().plan).toBe('solo_pro');
  });

  it('is dropped by an upgrade back to the plan Razorpay is still on', async () => {
    connect({ planId: 'plan_agency', scheduledPlanId: 'plan_team' });
    expect((await upgrade.POST(request('agency'))).status).toBe(200);
    expect(razorpay.nextCharge()).toBe('plan_agency');
    expect(row().plan).toBe('agency');
    expect(sent('PATCH')).toBe(0);
  });
});

describe('[BIL-005] when Razorpay gives no clear answer', () => {
  const WITHDRAW = 'POST /cancel_scheduled_changes';
  const unanswered = ['unreachable', 'timeout', 'down'] as const;
  let limits: number[];

  beforeEach(() => {
    limits = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      limits.push(ms);
      return AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));
    });
  });

  describe('to withdrawing a change', () => {
    beforeEach(async () => {
      await downgrade.POST(request('solo_pro'));
    });
    const failWith = (...faults: Fault[]) => {
      razorpay.subscription.faults = faults;
    };
    const expectStillScheduled = () => {
      expect(row()).toMatchObject({ plan: 'team', pending_plan: 'solo_pro' });
      expect(events()).toEqual(['downgrade_scheduled']);
    };
    const expectWithdrawn = () => {
      expect(razorpay.nextCharge()).toBe('plan_team');
      expect(row()).toMatchObject({ plan: 'team', pending_plan: null });
      expect(events()).toEqual(['downgrade_scheduled', 'downgrade_withdrawn']);
    };

    it('says the change still goes ahead when Razorpay refuses', async () => {
      failWith({ on: WITHDRAW, kind: 'refused' });
      const res = await downgrade.DELETE();
      expect(res.status).toBe(502);
      expect((await res.json()).error).toMatch(/still goes ahead/);
      expect(razorpay.nextCharge()).toBe('plan_solo');
      expectStillScheduled();
    });

    it.each(unanswered)(
      'keeps showing a change that was not withdrawn (%s)',
      async (kind) => {
        failWith({ on: WITHDRAW, kind });
        const res = await downgrade.DELETE();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toMatch(/may still take effect/);
        expect(razorpay.nextCharge()).toBe('plan_solo');
        expectStillScheduled();

        expect((await downgrade.DELETE()).status).toBe(200);
        expectWithdrawn();
      }
    );

    it.each(unanswered)(
      'finds out that it was withdrawn when only the reply was lost (%s)',
      async (kind) => {
        failWith({ on: WITHDRAW, kind, applied: true });
        expect((await downgrade.DELETE()).status).toBe(200);
        expectWithdrawn();
      }
    );

    it('claims nothing while it cannot find out, and settles it next time', async () => {
      failWith({ on: WITHDRAW, applied: true }, { on: 'GET' });
      const res = await downgrade.DELETE();
      expect(res.status).toBe(502);
      expect((await res.json()).error).toMatch(/may still take effect/);
      expectStillScheduled();

      expect((await downgrade.DELETE()).status).toBe(200);
      expectWithdrawn();
    });

    it('claims nothing when Razorpay does not say what is scheduled', async () => {
      razorpay.subscription.reportsScheduledChanges = false;
      expect((await downgrade.DELETE()).status).toBe(502);
      expectStillScheduled();
    });

    it('changes nothing when the subscription cannot be read first', async () => {
      failWith({ on: 'GET' });
      const res = await downgrade.DELETE();
      expect((await res.json()).error).toMatch(/nothing was changed/);
      expect(razorpay.nextCharge()).toBe('plan_solo');
      expectStillScheduled();
    });

    it('waits at most eight seconds for each answer', async () => {
      limits = [];
      await downgrade.DELETE();
      expect(limits).toEqual([8_000, 8_000, 8_000]);
    });
  });

  describe('to a plan change', () => {
    const changes = {
      downgrade: () => downgrade.POST(request('solo_pro')),
      upgrade: () => upgrade.POST(request('agency')),
    };
    const accepted = {
      downgrade: { plan: 'team', pending_plan: 'solo_pro' },
      upgrade: { plan: 'agency', pending_plan: null },
    };
    const charged = { downgrade: 'plan_solo', upgrade: 'plan_agency' };
    const cases = (['downgrade', 'upgrade'] as const).flatMap((change) =>
      unanswered.map((kind) => [change, kind] as const)
    );

    it.each(cases)(
      'saves nothing when Razorpay did not make the %s (%s)',
      async (change, kind) => {
        connect({ faults: [{ on: 'PATCH', kind }] });
        const res = await changes[change]();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toMatch(/nothing was changed/);
        expect(razorpay.nextCharge()).toBe('plan_team');
        expect(row()).toMatchObject({ plan: 'team', pending_plan: null });
        expect(events()).toEqual([]);
      }
    );

    it.each(cases)(
      'saves the %s Razorpay made when only the reply was lost (%s)',
      async (change, kind) => {
        connect({ faults: [{ on: 'PATCH', kind, applied: true }] });
        expect((await changes[change]()).status).toBe(200);
        expect(razorpay.nextCharge()).toBe(charged[change]);
        expect(row()).toMatchObject(accepted[change]);
      }
    );

    it.each(['downgrade', 'upgrade'] as const)(
      'does not say what happened to the %s when it cannot find out, and settles it next time',
      async (change) => {
        connect({ faults: [{ on: 'PATCH', applied: true }, { on: 'GET' }] });
        const res = await changes[change]();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toMatch(/may or may not/);
        expect(events()).toEqual([]);

        expect((await changes[change]()).status).toBe(200);
        expect(razorpay.nextCharge()).toBe(charged[change]);
        expect(row()).toMatchObject(accepted[change]);
      }
    );

    it('does not ask for an upgrade twice', async () => {
      connect({ faults: [{ on: 'PATCH', applied: true }, { on: 'GET' }] });
      await changes.upgrade();
      await changes.upgrade();
      expect(sent('PATCH')).toBe(1);
    });
  });

  describe.each([
    ['moving to Starter', () => downgrade.POST(request('starter'))],
    ['cancelling', () => cancel.POST()],
  ])('to %s', (_name, attempt) => {
    it.each(
      unanswered.flatMap((kind) => [
        [kind, false] as const,
        [kind, true] as const,
      ])
    )(
      'records nothing and says the plan may still end (%s, made: %s)',
      async (kind, applied) => {
        connect({ faults: [{ on: 'POST /cancel', kind, applied }] });
        const res = await attempt();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toMatch(/may or may not end/);
        expect(row()).toMatchObject({ status: 'active', pending_plan: null });
        expect(row().canceled_at).toBeNull();
        expect(events()).toEqual([]);
      }
    );
  });
});
