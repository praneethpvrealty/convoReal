import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkPlanLimit, getAccountPlan, getPlanLimits } from './gates';
import { PLAN_CONFIG, PLAN_ORDER } from './plan-config';
import type { Plan } from './types';
import type { AccountContext } from '@/lib/auth/account';

// Minimal chainable Supabase stub. The plan-limits lookup ends in
// `.single()`; the count queries (contacts/properties) await the builder
// returned by `.eq()` directly — so the builder is both thenable and
// carries `.single()`.
function makeCtx(opts: {
  planLimits?: { data: unknown; error: unknown };
  contacts?: { count: number | null; error: unknown };
  properties?: { count: number | null; error: unknown };
}): AccountContext {
  const supabase = {
    from(table: string) {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        single: () =>
          Promise.resolve(
            opts.planLimits ?? { data: null, error: { message: 'no row' } }
          ),
        then: (resolve: (v: unknown) => unknown) => {
          const result =
            table === 'contacts'
              ? (opts.contacts ?? { count: 0, error: null })
              : table === 'properties'
                ? (opts.properties ?? { count: 0, error: null })
                : { data: null, error: null };
          return Promise.resolve(result).then(resolve);
        },
      };
      return builder;
    },
  };
  return {
    supabase,
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'owner',
  } as unknown as AccountContext;
}

// An explicit starter plan-limits row, used to test checkPlanLimit's
// boundary logic independently of the getPlanLimits fallback constant.
function starterRow(overrides: Record<string, unknown> = {}) {
  return {
    account_id: 'acc-1',
    plan: 'starter',
    status: 'active',
    max_users: 1,
    max_contacts: 100,
    max_properties: 20,
    max_broadcasts_per_month: 0,
    has_ai: false,
    has_teams: false,
    ...overrides,
  };
}

describe('getPlanLimits fallback (view row missing)', () => {
  it('falls back to the enforced starter caps from the current migration', async () => {
    const limits = await getPlanLimits(
      makeCtx({ planLimits: { data: null, error: { message: 'no row' } } })
    );
    expect(limits.plan).toBe('starter');
    // These mirror the account_plan_limits view as last defined in
    // the latest account_plan_limits migration. The fallback must
    // stay in lockstep with the DB view and PLAN_CONFIG.starter.
    expect(limits.max_contacts).toBe(150);
    expect(limits.max_properties).toBe(50);
    expect(limits.max_users).toBe(1);
    expect(limits.max_broadcasts_per_month).toBe(0);
    expect(limits.has_ai).toBe(false);
  });

  it('returns the view row unchanged when present', async () => {
    const row = {
      account_id: 'acc-1',
      plan: 'agency',
      max_contacts: 999999,
      has_ai: true,
    };
    const limits = await getPlanLimits(
      makeCtx({ planLimits: { data: row, error: null } })
    );
    expect(limits.plan).toBe('agency');
    expect(limits.max_contacts).toBe(999999);
  });
});

describe('pricing config stays in sync with enforced caps', () => {
  // The pricing page (PLAN_CONFIG.starter) and the enforced fallback must
  // agree, or Starter users are promised limits the system won't grant.
  // This locks the two together — change one and this fails until the
  // other (and the DB view migration) is reconciled.
  it('PLAN_CONFIG.starter matches the enforced starter fallback', async () => {
    const enforced = await getPlanLimits(
      makeCtx({ planLimits: { data: null, error: { message: 'no row' } } })
    );
    expect(PLAN_CONFIG.starter.maxContacts).toBe(enforced.max_contacts);
    expect(PLAN_CONFIG.starter.maxProperties).toBe(enforced.max_properties);
    expect(PLAN_CONFIG.starter.maxUsers).toBe(enforced.max_users);
  });
});

describe('checkPlanLimit — contacts boundary', () => {
  it('allows when the current count is below the limit', async () => {
    const gate = await checkPlanLimit(
      makeCtx({
        planLimits: { data: starterRow(), error: null },
        contacts: { count: 99, error: null },
      }),
      'contacts'
    );
    expect(gate.allowed).toBe(true);
  });

  it('blocks at the limit (current >= limit)', async () => {
    const gate = await checkPlanLimit(
      makeCtx({
        planLimits: { data: starterRow(), error: null },
        contacts: { count: 100, error: null },
      }),
      'contacts'
    );
    expect(gate.allowed).toBe(false);
    expect(gate.limit).toBe(100);
  });

  it('fails OPEN when the count query errors (documented behavior)', async () => {
    const gate = await checkPlanLimit(
      makeCtx({
        planLimits: { data: starterRow(), error: null },
        contacts: { count: null, error: { message: 'db down' } },
      }),
      'contacts'
    );
    expect(gate.allowed).toBe(true);
  });
});

describe('checkPlanLimit — feature flags on starter fallback', () => {
  it('blocks AI on starter', async () => {
    const gate = await checkPlanLimit(makeCtx({}), 'ai');
    expect(gate.allowed).toBe(false);
    expect(gate.upgradeRequired).toBe('solo_pro');
  });

  it('gates meta_ads on the same flag as AI', async () => {
    const gate = await checkPlanLimit(makeCtx({}), 'meta_ads');
    expect(gate.allowed).toBe(false);
  });
});

describe('[MED-003] getAccountPlan', () => {
  function db(result: { data: unknown; error: unknown }) {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: () => Promise.resolve(result),
    };
    return { from: () => builder } as unknown as Parameters<
      typeof getAccountPlan
    >[0];
  }

  it('returns the plan on the row', async () => {
    await expect(
      getAccountPlan(db({ data: { plan: 'agency' }, error: null }), 'acc-1')
    ).resolves.toBe('agency');
  });

  it('defaults to starter only for a missing row', async () => {
    await expect(
      getAccountPlan(db({ data: null, error: null }), 'acc-1')
    ).resolves.toBe('starter');
  });

  it('surfaces a read error instead of downgrading the plan', async () => {
    await expect(
      getAccountPlan(
        db({ data: null, error: new Error('connection reset') }),
        'acc-1'
      )
    ).rejects.toThrow('connection reset');
  });
});

describe('[BIL-004] checkPlanLimit — broadcasts', () => {
  type Call = [string, ...unknown[]];

  function broadcastCtx(
    plan: Plan,
    used: { count: number | null; error?: unknown }
  ) {
    const calls: Call[] = [];
    const ctx = {
      accountId: 'acc-1',
      userId: 'user-1',
      supabase: {
        from(table: string) {
          if (table === 'account_plan_limits') {
            const row: Record<string, unknown> = {
              select: () => row,
              eq: () => row,
              single: async () => ({
                data: {
                  plan,
                  max_broadcasts_per_month:
                    PLAN_CONFIG[plan].maxBroadcastsPerMonth,
                },
                error: null,
              }),
            };
            return row;
          }
          const builder: Record<string, unknown> = {
            then: (resolve: (v: unknown) => unknown) =>
              Promise.resolve({ error: null, ...used }).then(resolve),
          };
          for (const step of ['select', 'eq', 'neq', 'or']) {
            builder[step] = (...args: unknown[]) => {
              calls.push([step, ...args]);
              return builder;
            };
          }
          return builder;
        },
      },
    } as unknown as AccountContext;
    return { ctx, calls };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('refuses every broadcast on Starter', async () => {
    const { ctx, calls } = broadcastCtx('starter', { count: 0 });
    const gate = await checkPlanLimit(ctx, 'broadcasts', 1);
    expect(gate).toMatchObject({
      allowed: false,
      upgradeRequired: 'solo_pro',
    });
    expect(calls).toEqual([]);
  });

  it('counts the people about to be messaged, not only those already sent', async () => {
    const { ctx } = broadcastCtx('solo_pro', { count: 380 });
    expect((await checkPlanLimit(ctx, 'broadcasts', 120)).allowed).toBe(true);
    const over = await checkPlanLimit(ctx, 'broadcasts', 121);
    expect(over).toMatchObject({ allowed: false, upgradeRequired: 'team' });
    expect(over.reason).toBe(
      'This needs 121 messages, but only 120 of the 500 broadcast messages a month in your Solo Pro plan are left. Choose fewer people, or upgrade in Settings → Billing.'
    );
  });

  it('says the month is used up, and points Agency at us', async () => {
    const { ctx } = broadcastCtx('agency', { count: 5000 });
    const gate = await checkPlanLimit(ctx, 'broadcasts');
    expect(gate.allowed).toBe(false);
    expect(gate.upgradeRequired).toBeUndefined();
    expect(gate.reason).toBe(
      'You have used all 5,000 broadcast messages a month in your Agency plan. Wait for the 1st, or contact us for a higher limit.'
    );
  });

  it("reads this account's undelivered-free count from the start of the month in India", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T19:00:00Z'));
    const { ctx, calls } = broadcastCtx('team', { count: 0 });
    await checkPlanLimit(ctx, 'broadcasts', 5);
    expect(calls).toContainEqual(['eq', 'broadcasts.account_id', 'acc-1']);
    expect(calls).toContainEqual([
      'or',
      'sent_at.gte."2026-12-31T18:30:00.000Z",and(sent_at.is.null,created_at.gte."2026-12-31T18:30:00.000Z")',
    ]);
    expect(calls).toContainEqual(['neq', 'status', 'failed']);
  });

  it('lets the send through but says so when the count cannot be read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ctx } = broadcastCtx('solo_pro', {
      count: null,
      error: { message: 'db down' },
    });
    expect((await checkPlanLimit(ctx, 'broadcasts', 900)).allowed).toBe(true);
    expect(logged).toHaveBeenCalled();
  });

  it('has the database enforce the caps each plan is sold with', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const latest = readdirSync(dir)
      .filter((f) => /^\d{14}_.*\.sql$/.test(f))
      .sort()
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .filter((sql) =>
        /create or replace function private\.get_account_plan_limits/i.test(sql)
      )
      .at(-1)!;
    const caps = [
      ...latest.matchAll(/case coalesce\(s\.plan[\s\S]*?end,/g),
    ].map((block) =>
      Object.fromEntries(
        [...block[0].matchAll(/when '(\w+)'::text then (\d+)/g)].map((m) => [
          m[1],
          Number(m[2]),
        ])
      )
    );
    const sold = (
      key:
        'maxUsers' | 'maxContacts' | 'maxProperties' | 'maxBroadcastsPerMonth'
    ) => Object.fromEntries(PLAN_ORDER.map((p) => [p, PLAN_CONFIG[p][key]]));
    expect(caps).toEqual([
      sold('maxUsers'),
      sold('maxContacts'),
      sold('maxProperties'),
      sold('maxBroadcastsPerMonth'),
    ]);
  });
});
