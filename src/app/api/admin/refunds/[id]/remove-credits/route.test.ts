import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { admin: true };

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => {
    if (!state.admin) throw new Error('forbidden');
    return { userId: 'admin-1' };
  },
}));

type RpcResult = {
  data: number | null;
  error: { message: string } | null;
};
const rpc = vi.fn(async (): Promise<RpcResult> => ({ data: 400, error: null }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));

const { POST } = await import('./route');

const ID = '7f1f2a52-5b0e-4a67-9d2a-0c1f3f6f9b11';
const call = (id = ID) =>
  POST(new Request('http://localhost', { method: 'POST' }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  state.admin = true;
  rpc.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('[BIL-009] POST /api/admin/refunds/[id]/remove-credits', () => {
  it('takes the credits back in the name of the admin', async () => {
    const res = await call();
    expect(await res.json()).toEqual({ data: { removed: 400 } });
    expect(rpc).toHaveBeenCalledWith('remove_refunded_credits', {
      p_refund_id: ID,
      p_admin_user_id: 'admin-1',
    });
  });

  it('is for platform admins only', async () => {
    state.admin = false;
    expect((await call()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not look up something that is not an id', async () => {
    expect((await call('1; DROP')).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [409, { data: 0, error: null }],
    [404, { data: null, error: null }],
    [500, { data: null, error: { message: 'connection lost' } }],
  ])('answers %i for %j', async (status, result) => {
    rpc.mockResolvedValueOnce(result);
    const res = await call();
    expect(res.status).toBe(status);
    expect((await res.json()).error).not.toContain('connection lost');
  });
});
