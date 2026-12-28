import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  status: 'purchased',
  writes: [] as string[],
}));

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => ({ accountId: 'acct-a', userId: 'user-a' }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        update: (row: { status: string }) => {
          state.writes.push(`${table}:${row.status}`);
          return builder;
        },
        single: async () => ({
          data:
            table === 'marketplace_items'
              ? { id: 'item-1', price_cents: 49900 }
              : { id: 'copy-1', status: state.status, flow_id: 'flow-1' },
          error: null,
        }),
        then: (resolve: (value: { error: null }) => void) =>
          resolve({ error: null }),
      };
      return builder;
    },
  }),
}));

import { POST } from './route';

const activate = () =>
  POST(new Request('http://test', { method: 'POST' }), {
    params: Promise.resolve({ id: 'item-1' }),
  });

beforeEach(() => {
  state.writes = [];
});

describe('[MKT-003] POST /api/marketplace/items/[id]/activate', () => {
  it('records the workspace as entitled before turning the flow on', async () => {
    state.status = 'purchased';
    const res = await activate();

    expect(res.status).toBe(200);
    expect(state.writes).toEqual([
      'account_marketplace_items:enabled',
      'flows:active',
    ]);
  });

  it('writes nothing for a workspace that has not paid', async () => {
    state.status = 'provisioned';
    const res = await activate();

    expect(res.status).toBe(402);
    expect(state.writes).toEqual([]);
  });
});
