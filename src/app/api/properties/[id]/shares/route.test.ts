import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  filters: [] as Array<[string, unknown]>,
  property: { data: { id: 'p-1' } as unknown, error: null as unknown },
  denied: false,
  role: '',
  load: vi.fn(),
  supabase: null as unknown,
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => {
    state.role = role;
    if (state.denied) throw new Error('Unauthorized');
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        state.filters.push([column, value]);
        return query;
      },
      maybeSingle: async () => state.property,
    };
    state.supabase = { from: () => query };
    return { accountId: 'acct-1', supabase: state.supabase };
  },
  toErrorResponse: (err: Error) =>
    Response.json(
      { error: err.message },
      { status: err.message === 'Unauthorized' ? 401 : 500 }
    ),
}));

vi.mock('@/lib/inventory/shared-contacts-query', () => ({
  loadSharedContacts: state.load,
}));

import { GET } from './route';

const get = () =>
  GET(new Request('http://test/api/properties/p-1/shares'), {
    params: Promise.resolve({ id: 'p-1' }),
  });

beforeEach(() => {
  state.filters.length = 0;
  state.property = { data: { id: 'p-1' }, error: null };
  state.denied = false;
  state.load.mockReset().mockResolvedValue([{ contactId: 'c-1' }]);
});

describe('[PRP-105] GET /api/properties/[id]/shares', () => {
  it('reads with the session client inside the session account', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: [{ contactId: 'c-1' }] });
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(state.role).toBe('viewer');
    expect(state.filters).toEqual([
      ['id', 'p-1'],
      ['account_id', 'acct-1'],
    ]);
    expect(state.load).toHaveBeenCalledWith(state.supabase, 'acct-1', 'p-1');
  });

  it('answers 404 for a listing outside the account and reads no shares', async () => {
    state.property = { data: null, error: null };
    expect((await get()).status).toBe(404);
    expect(state.load).not.toHaveBeenCalled();
  });

  it('reports a failed read instead of an empty list', async () => {
    state.load.mockRejectedValue(new Error('down'));
    expect((await get()).status).toBe(500);
  });

  it('refuses a caller without a session', async () => {
    state.denied = true;
    expect((await get()).status).toBe(401);
    expect(state.load).not.toHaveBeenCalled();
  });
});
