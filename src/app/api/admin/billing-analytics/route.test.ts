import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}));
vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => ({ userId: 'admin-1' }),
}));

const month = (name: string) => ({
  month: name,
  subscription_revenue_paise: 219900,
  topup_revenue_paise: 0,
});
let failing: string | null = null;
const answers: Record<string, unknown> = {
  billing_analytics: {
    plans: [],
    monthly: [month('2026-11'), month('2026-12')],
    recent_events: [],
  },
  admin_payment_refunds: {
    monthly: [{ month: '2026-12', refunds_paise: 50050 }],
    recent: [{ id: 'refund-1' }],
  },
};
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (name: string) =>
      name === failing
        ? { data: null, error: { message: 'down' } }
        : { data: answers[name], error: null },
  }),
}));

const { GET } = await import('./route');

beforeEach(() => {
  failing = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('[BIL-009] GET /api/admin/billing-analytics', () => {
  it('puts each month’s refunds beside its revenue', async () => {
    const body = await (await GET()).json();
    expect(body.monthly).toEqual([
      expect.objectContaining({ month: '2026-11', refunds: 0 }),
      expect.objectContaining({
        month: '2026-12',
        subscriptionRevenue: 2199,
        refunds: 500.5,
      }),
    ]);
    expect(body.refunds).toEqual([{ id: 'refund-1' }]);
  });

  it.each(['billing_analytics', 'admin_payment_refunds'])(
    'fails rather than show revenue without %s',
    async (name) => {
      failing = name;
      expect((await GET()).status).toBe(500);
    }
  );
});
