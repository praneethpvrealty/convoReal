import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  filters: [] as Array<[string, unknown]>,
  result: { data: [] as unknown[] | null, error: null as unknown },
  denied: false,
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    if (state.denied) throw new Error('Unauthorized');
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        state.filters.push([column, value]);
        return query;
      },
      then: <T>(done: (value: unknown) => T) =>
        Promise.resolve(state.result).then(done),
    };
    return { accountId: 'acct-1', supabase: { from: () => query } };
  },
  toErrorResponse: () =>
    Response.json({ error: 'Unauthorized' }, { status: 401 }),
}));

import { GET } from './route';

const get = () =>
  GET(new Request('http://test/api/properties/p-1/shares'), {
    params: Promise.resolve({ id: 'p-1' }),
  });

beforeEach(() => {
  state.filters.length = 0;
  state.result = { data: [], error: null };
  state.denied = false;
});

describe('[PRP-105] GET /api/properties/[id]/shares', () => {
  it('lists the shares of one listing inside the session account', async () => {
    state.result.data = [
      {
        contact_id: 'c-1',
        channel: 'whatsapp',
        created_at: '2026-12-04T15:16:23Z',
        last_shared_at: '2026-12-04T15:16:51Z',
        contact: {
          name: 'Asha',
          phone: '+919000000000',
          classification: 'Owner & Buyer',
          name_tag: null,
        },
      },
    ];
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([
      {
        contactId: 'c-1',
        name: 'Asha',
        phone: '+919000000000',
        classification: 'Owner & Buyer',
        nameTag: null,
        channel: 'whatsapp',
        sharedAt: '2026-12-04T15:16:51Z',
      },
    ]);
    expect(state.filters).toEqual([
      ['account_id', 'acct-1'],
      ['property_id', 'p-1'],
    ]);
  });

  it('reports a failed read instead of an empty list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.result = { data: null, error: { message: 'down' } };
    expect((await get()).status).toBe(500);
  });

  it('refuses a caller without a session', async () => {
    state.denied = true;
    expect((await get()).status).toBe(401);
  });
});
