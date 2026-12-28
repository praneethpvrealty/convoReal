import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const store: Record<string, Record<string, unknown>[]> = {};
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(store),
}));
vi.mock('@/lib/credits/stripe', () => ({
  verifyStripeWebhookSignature: (body: string) => JSON.parse(body),
}));
const creditPurchase = vi.hoisted(() => vi.fn());
vi.mock('@/lib/credits/grant', () => ({ creditPurchase }));

const { POST } = await import('./route');

const pay = () =>
  POST(
    new Request('http://localhost/api/billing/credits/topup-webhook-stripe', {
      method: 'POST',
      body: JSON.stringify({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_1',
            metadata: {
              type: 'credit_topup',
              account_id: 'acc-1',
              package_key: 'small',
            },
          },
        },
      }),
    }) as never
  );

beforeEach(() => {
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
  store.accounts = [{ id: 'acc-1' }];
  creditPurchase.mockReset();
  for (const level of ['log', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[BIL-010] a credit top-up paid through Stripe', () => {
  it('acknowledges it once the credits are added', async () => {
    creditPurchase.mockResolvedValue({ credited: true, credits: 500 });
    expect((await pay()).status).toBe(200);
  });

  it('answers 500 when they could not be added, so Stripe retries', async () => {
    creditPurchase.mockRejectedValue(new Error('down'));
    expect((await pay()).status).toBe(500);
  });

  it('settles a payment for a deleted workspace, naming it to refund', async () => {
    store.accounts = [];
    creditPurchase.mockRejectedValue(new Error('no workspace'));

    expect((await pay()).status).toBe(200);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain(
      'cs_1'
    );
  });
});
