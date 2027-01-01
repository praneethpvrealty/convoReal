import { describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const store = {
  marketplace_items: [
    { id: 'rupees', price_cents: 49_900, currency: 'INR', published: true },
    { id: 'dollars', price_cents: 599, currency: 'USD', published: true },
    { id: 'free', price_cents: 0, currency: 'INR', published: true },
  ],
  account_marketplace_items: [],
};

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({
    accountId: 'acct-1',
    supabase: memorySupabase(store),
  }),
}));

const { GET } = await import('./route');

describe('[BIL-014] GET /api/marketplace/items', () => {
  it.each([
    ['rupees', 49_900, 18, 58_882],
    ['dollars', 599, 0, 599],
    ['free', 0, 18, 0],
  ])(
    'says what an item priced in %s costs',
    async (id, price_cents, gst_percent, total_cents) => {
      const { items } = await (await GET()).json();
      expect(
        items.find((item: { id: string }) => item.id === id)
      ).toMatchObject({ price_cents, gst_percent, total_cents });
    }
  );
});
