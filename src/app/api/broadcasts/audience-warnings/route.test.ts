import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireRole = vi.fn();
const checkBroadcastAudience = vi.fn();

vi.mock('@/lib/auth/account', () => ({
  requireRole: (role: string) => requireRole(role),
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 403 }),
}));
vi.mock('@/lib/broadcasts/audience-check', () => ({ checkBroadcastAudience }));

const { POST } = await import('./route');

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/broadcasts/audience-warnings', {
      method: 'POST',
      body: JSON.stringify(body),
    }) as never
  );

beforeEach(() => {
  requireRole.mockReset().mockResolvedValue({
    supabase: { marker: 'caller' },
    accountId: 'acc-1',
    userId: 'user-1',
  });
  checkBroadcastAudience.mockReset().mockResolvedValue({ limited: 2 });
});

describe('POST /api/broadcasts/audience-warnings', () => {
  it('[BRC-005] checks the caller’s own audience', async () => {
    const res = await post({
      audience: { type: 'all' },
      optedInOnly: true,
      message: 'Hello',
    });
    expect(await res.json()).toEqual({ data: { limited: 2 } });
    expect(requireRole).toHaveBeenCalledWith('agent');
    expect(checkBroadcastAudience).toHaveBeenCalledWith(
      { supabase: { marker: 'caller' }, accountId: 'acc-1' },
      { type: 'all' },
      { optedInOnly: true, message: 'Hello' }
    );
  });

  it('[BRC-005] refuses a caller who cannot send and a missing audience', async () => {
    expect((await post({})).status).toBe(400);
    requireRole.mockRejectedValue(new Error('Insufficient role'));
    expect((await post({ audience: { type: 'all' } })).status).toBe(403);
    expect(checkBroadcastAudience).not.toHaveBeenCalled();
  });
});
