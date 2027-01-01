import { expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      from: () => query,
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: { message: 'down' } }),
    };
    return query;
  },
}));

const { billingDetailsRequired } = await import('./billing-details-gate');

it('[BIL-013] starts no payment when it cannot tell, and does not claim the details are missing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const res = await billingDetailsRequired({
    accountId: 'acc-1',
    role: 'owner',
  });
  expect(res?.status).toBe(500);
  expect(await res?.json()).toEqual({
    error: 'Your payment could not be started. Please try again.',
  });
});
