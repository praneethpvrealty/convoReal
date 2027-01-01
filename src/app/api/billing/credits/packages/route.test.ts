import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  billing: { currency: 'INR', gateway: 'razorpay' },
}));

const LISTED = [
  { currency: 'INR', gateway: 'razorpay', amount_minor: 49_900 },
  { currency: 'USD', gateway: 'stripe', amount_minor: 599 },
];

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({ accountId: 'acc-1' }),
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/credits/currency', () => ({
  getOrDetectBillingGateway: async () => state.billing,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    let currency: unknown;
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        if (column === 'credit_package_prices.currency') currency = value;
        return query;
      },
      order: async () => ({
        data: [
          {
            key: 'pro',
            name: 'Pro',
            credits: 6_000,
            credit_package_prices: LISTED.filter(
              (price) => price.currency === currency
            ),
          },
        ],
        error: null,
      }),
    };
    return { from: () => query };
  },
}));

const { GET } = await import('./route');

const firstPack = async () => (await (await GET()).json()).packages[0];

beforeEach(() => {
  state.billing = { currency: 'INR', gateway: 'razorpay' };
});

describe('[BIL-014] the credit packs on sale', () => {
  it('say what GST adds to a rupee price, and the total', async () => {
    expect(await firstPack()).toMatchObject({
      currency: 'INR',
      amountMinor: 49_900,
      gstPercent: 18,
      gstMinor: 8_982,
      totalMinor: 58_882,
    });
  });

  it('add nothing to a price in another currency', async () => {
    state.billing = { currency: 'USD', gateway: 'stripe' };
    expect(await firstPack()).toMatchObject({
      currency: 'USD',
      amountMinor: 599,
      gstPercent: 0,
      gstMinor: 0,
      totalMinor: 599,
    });
  });
});
