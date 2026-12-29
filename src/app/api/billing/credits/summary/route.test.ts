import { beforeEach, describe, expect, it, vi } from 'vitest';

const range = vi.fn();
const eq = vi.fn();

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => {
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => {
        eq(...args);
        return query;
      },
      gte: () => query,
      order: () => query,
      range,
    };
    return { accountId: 'acc-1', supabase: { from: () => query } };
  },
  toErrorResponse: () => new Response(null, { status: 500 }),
}));

import { GET } from './route';

const request = () =>
  new Request('http://localhost/api/billing/credits/summary?range=3m');

describe('[CRD-010] GET /api/billing/credits/summary', () => {
  beforeEach(() => vi.clearAllMocks());

  it('counts charges beyond the first page', async () => {
    const total = 1700;
    range.mockImplementation(async (from: number, to: number) => ({
      data: Array.from(
        { length: Math.max(0, Math.min(to + 1, total) - from) },
        () => ({ ai_feature: 'chatbot_auto_reply', amount: -2 })
      ),
      error: null,
    }));
    const json = await (await GET(request())).json();
    expect(json).toMatchObject({ range: '3m', totalSpent: 3400 });
    expect(range.mock.calls.length).toBeGreaterThan(1);
    expect(eq).toHaveBeenCalledWith('account_id', 'acc-1');
  });

  it('fails rather than reporting a partial total', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    range.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await GET(request())).status).toBe(500);
  });
});
