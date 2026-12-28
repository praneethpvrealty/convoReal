import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: async () => ({
    accountId: 'acc-1',
    supabase: memorySupabase(state.tables),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(state.tables),
}));

import { POST } from './route';

const row = (): Row => state.tables.subscriptions[0];

beforeEach(() => {
  state.tables = {
    account_plan_limits: [{ account_id: 'acc-1', plan: 'team' }],
    subscriptions: [
      {
        account_id: 'acc-1',
        plan: 'team',
        status: 'active',
        razorpay_subscription_id: 'sub_1',
        current_period_end: '2027-01-20T00:00:00Z',
      },
    ],
    subscription_events: [],
  };
  stubRazorpayKeys();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/billing/cancel', () => {
  it('[BIL-006] cancels at the end of the paid cycle', async () => {
    const { fetchMock, cancelled } = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
    });
    vi.stubGlobal('fetch', fetchMock);

    expect((await POST()).status).toBe(200);
    expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: true }]);
    expect(row().status).toBe('canceled');
    expect(row().canceled_at).toBeTruthy();
  });

  it('[BIL-006] cancels a plan activated before the server had Razorpay keys', async () => {
    row().razorpay_subscription_id = 'sub_mock_ab12';
    const { fetchMock } = fakeRazorpaySubscriptions({ statuses: {} });
    vi.stubGlobal('fetch', fetchMock);

    expect((await POST()).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(row().status).toBe('canceled');
  });

  it('[BIL-006] does not record a cancellation it has no keys to send', async () => {
    vi.unstubAllEnvs();
    vi.stubEnv('RAZORPAY_KEY_ID', '');
    vi.stubEnv('RAZORPAY_KEY_SECRET', '');

    const res = await POST();

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Razorpay is not configured');
    expect(row().status).toBe('active');
    expect(row().canceled_at).toBeUndefined();
    expect(state.tables.subscription_events).toEqual([]);
  });

  it.each(['unreachable', 'refused'] as const)(
    '[BIL-006] does not record a cancellation Razorpay did not take (%s)',
    async (fault) => {
      const { fetchMock } = fakeRazorpaySubscriptions({
        statuses: { sub_1: 'active' },
        faults: { POST: fault },
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await POST();

      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('Razorpay');
      expect(row().status).toBe('active');
      expect(row().canceled_at).toBeUndefined();
      expect(
        state.tables.subscription_events.filter(
          (event) => event.event_type === 'canceled'
        )
      ).toEqual([]);
    }
  );
});
