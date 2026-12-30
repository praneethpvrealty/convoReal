import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  list: vi.fn(),
  clear: vi.fn(),
  account: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: state.account,
  toErrorResponse: (err: Error & { status?: number }) =>
    Response.json({ error: err.message }, { status: err.status ?? 500 }),
}));
vi.mock('@/lib/copilot/live/saved-results', () => ({
  listLiveResults: state.list,
  clearLiveResults: state.clear,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

import { DELETE, GET } from './route';

const ctx = { accountId: 'acct-1', userId: 'user-1' };

beforeEach(() => {
  state.account.mockReset().mockResolvedValue(ctx);
  state.list.mockReset().mockResolvedValue([{ id: 'r1' }]);
  state.clear.mockReset().mockResolvedValue(undefined);
});

describe('/api/copilot/live/history', () => {
  it('[CPL-051] lists and clears the results of the signed-in member', async () => {
    expect(await (await GET()).json()).toEqual({ data: [{ id: 'r1' }] });
    expect(state.list).toHaveBeenCalledWith(ctx);
    expect((await DELETE()).status).toBe(200);
    expect(state.clear).toHaveBeenCalledWith(ctx);
  });

  it('[CPL-051] refuses a caller who is not signed in', async () => {
    state.account.mockRejectedValue(
      Object.assign(new Error('Unauthorized'), { status: 401 })
    );
    expect((await GET()).status).toBe(401);
    expect((await DELETE()).status).toBe(401);
    expect(state.list).not.toHaveBeenCalled();
    expect(state.clear).not.toHaveBeenCalled();
  });
});
