import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  wallet: {} as Record<string, unknown>,
  subscription: null as Record<string, unknown> | null,
  subscriptionError: null as { message: string } | null,
  rpc: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      h.rpc(fn, args);
      h.wallet = {
        ...h.wallet,
        monthly_credits: args.p_monthly_amount,
        monthly_reset_at: args.p_reset_at,
      };
      return { error: null };
    },
    from: (table: string) => {
      const reply = async () =>
        table === 'credit_wallets'
          ? { data: { ...h.wallet }, error: null }
          : { data: h.subscription, error: h.subscriptionError };
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: reply,
        single: reply,
      };
      return builder;
    },
  }),
}));

import { getOrCreateWallet } from './wallet';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-15T00:00:00.000Z'));
  h.rpc.mockReset();
  h.wallet = {
    account_id: 'acc-1',
    monthly_credits: 0,
    monthly_reset_at: '2026-03-10T00:00:00.000Z',
  };
  h.subscription = {
    plan: 'team',
    billing_cycle: 'annual',
    current_period_start: '2026-02-10T00:00:00.000Z',
    current_period_end: '2027-02-10T00:00:00.000Z',
  };
  h.subscriptionError = null;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('[CRD-007] getOrCreateWallet', () => {
  it("refills an annual plan's month once it is due", async () => {
    const wallet = await getOrCreateWallet('acc-1');
    expect(wallet.monthly_credits).toBe(2000);
    expect(h.rpc).toHaveBeenCalledWith('grant_subscription_credits_tx', {
      p_account_id: 'acc-1',
      p_monthly_amount: 2000,
      p_bonus_delta: 0,
      p_reset_at: '2026-04-10T00:00:00.000Z',
    });

    await getOrCreateWallet('acc-1');
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it('never refills a monthly plan before its renewal is charged', async () => {
    h.subscription!.billing_cycle = 'monthly';
    expect((await getOrCreateWallet('acc-1')).monthly_credits).toBe(0);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it.each([null, { plan: 'starter' }])(
    'still gives Starter its 100 a month (%j)',
    async (subscription) => {
      h.subscription = subscription;
      expect((await getOrCreateWallet('acc-1')).monthly_credits).toBe(100);
    }
  );

  it('does not drop a paid plan to 100 when the plan cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.wallet.monthly_credits = 1400;
    h.subscriptionError = { message: 'db down' };
    expect((await getOrCreateWallet('acc-1')).monthly_credits).toBe(1400);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  describe('when the last grant was dated to the end of the paid term', () => {
    beforeEach(() => {
      h.wallet.monthly_credits = 40;
      h.wallet.monthly_reset_at = h.subscription!.current_period_end;
    });

    it('puts the wallet back on the monthly schedule, once', async () => {
      const wallet = await getOrCreateWallet('acc-1');
      expect(wallet).toMatchObject({
        monthly_credits: 2000,
        monthly_reset_at: '2026-04-10T00:00:00.000Z',
      });
      await getOrCreateWallet('acc-1');
      expect(h.rpc).toHaveBeenCalledTimes(1);
    });

    it('does not repeat the first month, which that grant covered', async () => {
      vi.setSystemTime(new Date('2026-03-09T00:00:00.000Z'));
      expect((await getOrCreateWallet('acc-1')).monthly_credits).toBe(40);
      vi.setSystemTime(new Date('2026-03-10T00:00:00.000Z'));
      expect((await getOrCreateWallet('acc-1')).monthly_credits).toBe(2000);
    });

    it.each([
      ['Starter', { plan: 'starter' }],
      ['a monthly plan', { billing_cycle: 'monthly' }],
    ])('leaves %s alone', async (_name, change) => {
      Object.assign(h.subscription!, change);
      expect((await getOrCreateWallet('acc-1')).monthly_credits).toBe(40);
      expect(h.rpc).not.toHaveBeenCalled();
    });
  });

  it('never refills early over the longest month a grant can span', async () => {
    Object.assign(h.subscription!, {
      current_period_start: '2026-01-31T00:00:00.000Z',
      current_period_end: '2027-01-31T00:00:00.000Z',
    });
    h.wallet.monthly_reset_at = '2026-02-28T00:00:00.000Z';
    for (let day = 0; day < 365; day++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 1, 28 + day)));
      if (Date.now() >= Date.UTC(2027, 0, 31)) break;
      await getOrCreateWallet('acc-1');
    }
    expect(h.rpc).toHaveBeenCalledTimes(11);
  });
});
