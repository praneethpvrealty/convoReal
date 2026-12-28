import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
  state: {
    walletsByCode: {} as Record<string, { account_id: string }>,
    existingReferralByReferee: {} as Record<string, { id: string }>,
    profilesByAccount: {} as Record<
      string,
      { phone: string | null; full_name?: string | null; user_id?: string }
    >,
    walletsByAccount: {} as Record<string, Record<string, unknown>>,
    openReferral: null as Record<string, unknown> | null,
    convertedReferrals: [] as Record<string, unknown>[],
    lastSignIn: '2026-01-09T00:00:00Z',
    voidNotified: vi.fn(() => Promise.resolve()),
    rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
    rpcResults: [] as { data: unknown; error: { message: string } | null }[],
    accountsWithReferredByCode: [] as {
      id: string;
      referred_by_code: string;
    }[],
    notified: vi.fn(() => Promise.resolve()),
  },
}));

vi.mock('@/lib/supabase/admin', () => {
  const { state } = h;

  function builder(table: string) {
    const ops: { type: string; filters: [string, unknown][] } = {
      type: 'select',
      filters: [],
    };
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (col: string, val: unknown) => {
        ops.filters.push([col, val]);
        return b;
      },
      in: () => {
        ops.type = 'open';
        return b;
      },
      not: () => b,
      lt: () => b,
      lte: () => b,
      or: () => b,
      maybeSingle: () => {
        if (table === 'credit_wallets') {
          const code = ops.filters.find(([c]) => c === 'referral_code')?.[1] as
            string | undefined;
          return Promise.resolve({
            data: code ? (state.walletsByCode[code] ?? null) : null,
            error: null,
          });
        }
        if (table === 'referrals' && ops.type === 'open') {
          return Promise.resolve({ data: state.openReferral, error: null });
        }
        if (table === 'referrals') {
          const referee = ops.filters.find(
            ([c]) => c === 'referee_account_id'
          )?.[1] as string | undefined;
          return Promise.resolve({
            data: (referee && state.existingReferralByReferee[referee]) ?? null,
            error: null,
          });
        }
        if (table === 'profiles') {
          const acct = ops.filters.find(([c]) => c === 'account_id')?.[1] as
            string | undefined;
          return Promise.resolve({
            data: (acct && state.profilesByAccount[acct]) ?? null,
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
      single: () => {
        if (table === 'credit_wallets') {
          const acct = ops.filters.find(([c]) => c === 'account_id')?.[1] as
            string | undefined;
          return Promise.resolve({
            data: (acct && state.walletsByAccount[acct]) ?? null,
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve: (v: { data: unknown; error: unknown }) => unknown) => {
        if (table === 'accounts') {
          return Promise.resolve({
            data: state.accountsWithReferredByCode,
            error: null,
          }).then(resolve);
        }
        return Promise.resolve({
          data: table === 'referrals' ? state.convertedReferrals : null,
          error: null,
        }).then(resolve);
      },
    };
    return b;
  }

  return {
    supabaseAdmin: () => ({
      from: (table: string) => builder(table),
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: { last_sign_in_at: state.lastSignIn } },
          }),
        },
      },
      rpc: (fn: string, args: Record<string, unknown>) => {
        state.rpcCalls.push({ fn, args });
        return Promise.resolve(
          state.rpcResults.shift() ?? { data: true, error: null }
        );
      },
    }),
  };
});

vi.mock('./wallet', () => ({
  getOrCreateWallet: vi.fn(() => Promise.resolve({})),
}));

vi.mock('./notify', () => ({
  notifyManagerReferralConverted: h.state.notified,
  notifyReferrerPendingVoided: h.state.voidNotified,
}));

const {
  processReferralSignup,
  processReferralConversion,
  payoutPassiveEarn,
  payoutPassiveEarnAll,
  processUnclaimedReferralSignups,
  activatePendingReferrals,
  voidPendingReferral,
} = await import('./referral');

describe('processReferralSignup', () => {
  beforeEach(() => {
    h.state.walletsByCode = { REF123: { account_id: 'referrer-acct' } };
    h.state.existingReferralByReferee = {};
    h.state.profilesByAccount = { 'referee-acct': { phone: '+919876543210' } };
    h.state.rpcCalls = [];
    h.state.rpcResults = [];
  });

  it('rejects a code that does not resolve to any wallet', async () => {
    const result = await processReferralSignup('referee-acct', 'DOESNOTEXIST');
    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/not found/i);
    expect(h.state.rpcCalls).toHaveLength(0);
  });

  it('rejects self-referral (referrer and referee are the same account)', async () => {
    h.state.walletsByCode.SELFCODE = { account_id: 'referee-acct' };
    const result = await processReferralSignup('referee-acct', 'SELFCODE');
    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/self-referral/i);
  });

  it('rejects an account that already has a referral source', async () => {
    h.state.existingReferralByReferee['referee-acct'] = { id: 'existing-ref' };
    const result = await processReferralSignup('referee-acct', 'REF123');
    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/already has a referral/i);
  });

  it('[CRD-008] records the referral and both rewards in one call', async () => {
    const result = await processReferralSignup('referee-acct', 'REF123');

    expect(result.created).toBe(true);
    expect(h.state.rpcCalls).toEqual([
      {
        fn: 'record_referral_signup_tx',
        args: {
          p_referrer_account_id: 'referrer-acct',
          p_referee_account_id: 'referee-acct',
          p_amount: 200,
          p_phone_verified: true,
        },
      },
    ]);
  });

  it('[CRD-008] reports a refused grant instead of a created referral', async () => {
    h.state.rpcResults = [
      { data: null, error: { message: 'credit_wallets_check' } },
    ];
    await expect(
      processReferralSignup('referee-acct', 'REF123')
    ).rejects.toThrow(/credit_wallets_check/);
  });

  it('[CRD-008] creates nothing when another run recorded the referral first', async () => {
    h.state.rpcResults = [{ data: false, error: null }];
    const result = await processReferralSignup('referee-acct', 'REF123');
    expect(result.created).toBe(false);
  });
});

describe('processUnclaimedReferralSignups', () => {
  beforeEach(() => {
    h.state.walletsByCode = { REF123: { account_id: 'referrer-acct' } };
    h.state.existingReferralByReferee = {};
    h.state.profilesByAccount = { 'referee-acct': { phone: '+919876543210' } };
    h.state.rpcCalls = [];
    h.state.rpcResults = [];
    h.state.accountsWithReferredByCode = [];
  });

  it('processes an account with a captured referred_by_code and no existing referral row', async () => {
    h.state.accountsWithReferredByCode = [
      { id: 'referee-acct', referred_by_code: 'REF123' },
    ];

    const result = await processUnclaimedReferralSignups();

    expect(result).toEqual({ processed: 1, failed: 0, checked: 1 });
    expect(h.state.rpcCalls).toHaveLength(1);
  });

  it('[CRD-008] carries on past an account that fails', async () => {
    h.state.accountsWithReferredByCode = [
      { id: 'referee-acct', referred_by_code: 'REF123' },
      { id: 'second-acct', referred_by_code: 'REF123' },
    ];
    h.state.rpcResults = [{ data: null, error: { message: 'refused' } }];

    const result = await processUnclaimedReferralSignups();

    expect(result).toEqual({ processed: 1, failed: 1, checked: 2 });
  });

  it('skips accounts that already have a referrals row (idempotent)', async () => {
    h.state.accountsWithReferredByCode = [
      { id: 'referee-acct', referred_by_code: 'REF123' },
    ];
    h.state.existingReferralByReferee['referee-acct'] = {
      id: 'already-processed',
    };

    const result = await processUnclaimedReferralSignups();

    expect(result).toEqual({ processed: 0, failed: 0, checked: 1 });
    expect(h.state.rpcCalls).toHaveLength(0);
  });

  it('does nothing when no accounts have a captured referral code', async () => {
    const result = await processUnclaimedReferralSignups();
    expect(result).toEqual({ processed: 0, failed: 0, checked: 0 });
  });
});

describe('[CRD-008] processReferralConversion', () => {
  beforeEach(() => {
    h.state.openReferral = {
      id: 'ref-1',
      referrer_account_id: 'referrer-acct',
      referee_account_id: 'referee-acct',
      status: 'active',
    };
    h.state.walletsByAccount = { 'referrer-acct': { paid_referral_count: 0 } };
    h.state.rpcCalls = [];
    h.state.rpcResults = [];
    h.state.notified.mockClear();
  });

  it('records the conversion and pays the bonus in one call', async () => {
    h.state.rpcResults = [{ data: 'converted', error: null }];
    await processReferralConversion('referee-acct', 'team');

    expect(h.state.rpcCalls).toHaveLength(1);
    expect(h.state.rpcCalls[0]).toMatchObject({
      fn: 'convert_referral_tx',
      args: {
        p_referral_id: 'ref-1',
        p_plan: 'team',
        p_paid_count: 1,
        p_tier: 'bronze',
        p_signup_amount: 200,
      },
    });
    expect(h.state.rpcCalls[0].args.p_amount).toBeGreaterThan(0);
    expect(h.state.notified).toHaveBeenCalledTimes(1);
  });

  it('works the bonus out again when the referrer moved meanwhile', async () => {
    h.state.rpcResults = [
      { data: 'stale', error: null },
      { data: 'converted', error: null },
    ];
    await processReferralConversion('referee-acct', 'team');
    expect(h.state.rpcCalls).toHaveLength(2);
    expect(h.state.notified).toHaveBeenCalledTimes(1);
  });

  it('announces nothing when it is refused, already done or never settles', async () => {
    h.state.rpcResults = [{ data: null, error: { message: 'refused' } }];
    await expect(
      processReferralConversion('referee-acct', 'team')
    ).rejects.toThrow(/refused/);

    h.state.rpcResults = [{ data: 'skipped', error: null }];
    await processReferralConversion('referee-acct', 'team');

    h.state.rpcResults = Array.from({ length: 5 }, () => ({
      data: 'stale',
      error: null,
    }));
    await expect(
      processReferralConversion('referee-acct', 'team')
    ).rejects.toThrow(/not converted/);

    expect(h.state.notified).not.toHaveBeenCalled();
  });
});

describe('[CRD-008] settling a pending referral', () => {
  const pending = {
    id: 'ref-1',
    referrer_account_id: 'referrer-acct',
    referee_account_id: 'referee-acct',
    status: 'pending' as const,
    signed_up_at: '2026-01-01T00:00:00Z',
  } as Parameters<typeof voidPendingReferral>[0];

  beforeEach(() => {
    h.state.rpcCalls = [];
    h.state.rpcResults = [];
    h.state.voidNotified.mockClear();
    h.state.convertedReferrals = [{ ...pending }, { ...pending, id: 'ref-2' }];
    h.state.profilesByAccount = {
      'referee-acct': { phone: '1', user_id: 'user-1' },
    };
  });

  it('releases the reward and moves the status in one call', async () => {
    await expect(activatePendingReferrals()).resolves.toEqual({
      activated: 2,
      checked: 2,
    });
    expect(h.state.rpcCalls).toEqual([
      {
        fn: 'settle_pending_referral_tx',
        args: { p_referral_id: 'ref-1', p_amount: 200 },
      },
      {
        fn: 'settle_pending_referral_tx',
        args: { p_referral_id: 'ref-2', p_amount: 200 },
      },
    ]);
  });

  it('does not count or reopen one that converted while the cron ran', async () => {
    h.state.rpcResults = [{ data: false, error: null }];
    await expect(activatePendingReferrals()).resolves.toEqual({
      activated: 1,
      checked: 2,
    });
  });

  it('voids with a reason, and tells the referrer only when it did', async () => {
    h.state.rpcResults = [{ data: false, error: null }];
    await voidPendingReferral(pending, 'abuse');
    expect(h.state.voidNotified).not.toHaveBeenCalled();

    await voidPendingReferral(pending, 'abuse');
    expect(h.state.rpcCalls[1]).toEqual({
      fn: 'settle_pending_referral_tx',
      args: { p_referral_id: 'ref-1', p_amount: 200, p_void_reason: 'abuse' },
    });
    expect(h.state.voidNotified).toHaveBeenCalledTimes(1);
  });
});

describe('payoutPassiveEarn', () => {
  beforeEach(() => {
    h.state.rpcCalls = [];
    h.state.rpcResults = [];
    h.state.walletsByAccount = { 'referrer-acct': { referral_tier: 'bronze' } };
  });

  function baseReferral(
    overrides: Partial<Parameters<typeof payoutPassiveEarn>[0]> = {}
  ) {
    return {
      id: 'ref-1',
      referrer_account_id: 'referrer-acct',
      referee_account_id: 'referee-acct',
      status: 'converted' as const,
      referee_plan: 'team',
      passive_earn_months: 0,
      passive_earn_expires_at: null,
      referee_phone_verified: true,
      signup_ip: null,
      signed_up_at: '2026-01-01T00:00:00Z',
      activated_at: '2026-01-08T00:00:00Z',
      converted_at: '2026-01-10T00:00:00Z',
      ...overrides,
    };
  }

  it('is idempotent — refuses to pay once 12 months have already been paid', async () => {
    const result = await payoutPassiveEarn(
      baseReferral({ passive_earn_months: 12 })
    );
    expect(result.paid).toBe(false);
    expect(h.state.rpcCalls).toHaveLength(0);
  });

  it('refuses to pay once the 12-month window has expired', async () => {
    const result = await payoutPassiveEarn(
      baseReferral({ passive_earn_expires_at: '2020-01-01T00:00:00Z' })
    );
    expect(result.paid).toBe(false);
    expect(h.state.rpcCalls).toHaveLength(0);
  });

  it('refuses to pay when the referee has no recognized plan', async () => {
    const result = await payoutPassiveEarn(
      baseReferral({ referee_plan: null })
    );
    expect(result.paid).toBe(false);
  });

  it('pays 10% of the monthly grant for a Team-plan referee at bronze tier', async () => {
    const result = await payoutPassiveEarn(baseReferral());
    expect(result.paid).toBe(true);
    const call = h.state.rpcCalls.find(
      (c) => c.fn === 'pay_referral_passive_tx'
    );
    // Team monthly grant is 2000 -> 10% = 200, bronze multiplier = 1x
    expect(call?.args).toMatchObject({
      p_referral_id: 'ref-1',
      p_amount: 200,
      p_month: 1,
    });
  });

  it('applies the referrer tier multiplier to the passive payout', async () => {
    h.state.walletsByAccount['referrer-acct'] = { referral_tier: 'gold' };
    const result = await payoutPassiveEarn(baseReferral());
    expect(result.paid).toBe(true);
    const call = h.state.rpcCalls.find(
      (c) => c.fn === 'pay_referral_passive_tx'
    );
    // 2000 * 10% * 1.25 (gold) = 250
    expect(call?.args.p_amount).toBe(250);
  });

  it('[CRD-008] does not count a month that was already paid', async () => {
    h.state.rpcResults = [{ data: false, error: null }];
    expect(await payoutPassiveEarn(baseReferral())).toEqual({ paid: false });
  });

  it('[CRD-008] reports a refused payout and pays the rest of the batch', async () => {
    h.state.convertedReferrals = [
      baseReferral(),
      baseReferral({ id: 'ref-2' }),
    ];
    h.state.rpcResults = [{ data: null, error: { message: 'refused' } }];
    expect(await payoutPassiveEarnAll()).toEqual({
      paid: 1,
      failed: 1,
      checked: 2,
    });
  });
});
