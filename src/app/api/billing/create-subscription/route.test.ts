import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
let store: { subscriptions: Row[]; subscription_events: Row[] };
let failEvents = false;

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'acc-1', userId: 'user-1' }),
  toErrorResponse: (err: unknown) => {
    throw err;
  },
}));
vi.mock('@/lib/billing/gates', () => ({
  getPlanLimits: async () => ({ plan: 'starter' }),
}));
vi.mock('@/lib/credits/grant', () => ({ grantSubscriptionCredits: vi.fn() }));
vi.mock('@/lib/credits/referral', () => ({
  processReferralConversion: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) =>
      failEvents && table === 'subscription_events'
        ? { insert: async () => ({ error: { message: 'insert failed' } }) }
        : memorySupabase(store).from(table),
  }),
}));

const { POST } = await import('./route');

function openCheckout() {
  return POST(
    new Request('http://localhost/api/billing/create-subscription', {
      method: 'POST',
      body: JSON.stringify({ plan: 'team', cycle: 'annual' }),
    }) as never
  );
}

beforeEach(() => {
  failEvents = false;
  store = {
    subscriptions: [{ account_id: 'acc-1', plan: 'starter', status: 'active' }],
    subscription_events: [],
  };
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
  vi.stubEnv('RAZORPAY_PLAN_TEAM_ANNUAL', 'plan_team_annual');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ id: 'sub_new', short_url: 'https://rzp.io/i/x' }),
          { status: 200 }
        )
    )
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[BIL-001] POST /api/billing/create-subscription', () => {
  it('opens Razorpay checkout without touching the current plan', async () => {
    const before = structuredClone(store.subscriptions);
    const res = await openCheckout();
    expect(res.status).toBe(200);
    expect((await res.json()).checkoutUrl).toBe('https://rzp.io/i/x');
    expect(store.subscriptions).toEqual(before);
    expect(store.subscription_events).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        event_type: 'subscription_created',
        from_plan: 'starter',
        to_plan: 'team',
        razorpay_event_id: 'sub_new',
        metadata: expect.objectContaining({ cycle: 'annual' }),
      }),
    ]);
  });

  it('hands out no payment link when the checkout cannot be recorded', async () => {
    failEvents = true;
    const res = await openCheckout();
    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty('checkoutUrl');
  });
});
