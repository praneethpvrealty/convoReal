import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  refusal: null as { code: string; message: string } | null,
}));

vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: async () => {
    const db = memorySupabase(state.tables);
    const from = (table: string) =>
      state.refusal && table === 'property_share_grants'
        ? {
            insert: () => ({
              select: () => ({
                single: async () => ({ data: null, error: state.refusal }),
              }),
            }),
          }
        : db.from(table);
    return {
      accountId: 'acc-1',
      userId: 'user-1',
      role: 'owner',
      supabase: { ...db, from },
    };
  },
}));

import { POST } from './route';

const create = () =>
  POST(
    new Request('http://localhost/', {
      method: 'POST',
      body: JSON.stringify({ reveal_location: true }),
    }),
    { params: Promise.resolve({ id: 'p1' }) }
  );

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.refusal = null;
  state.tables = {
    properties: [{ id: 'p1', account_id: 'acc-1', moderation_hold_at: null }],
    property_share_grants: [],
  };
});

describe('[SAF-005] creating a private link', () => {
  it('works for a listing that is not hidden', async () => {
    expect((await create()).status).toBe(200);
    expect(state.tables.property_share_grants).toHaveLength(1);
  });

  it('is refused for a hidden listing, and nothing is written', async () => {
    state.tables.properties[0].moderation_hold_at = '2026-12-30T05:00:00Z';
    const res = await create();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'LISTING_HIDDEN' });
    expect(state.tables.property_share_grants).toEqual([]);
  });

  it('is refused the same way when the hold is placed after the check', async () => {
    state.refusal = { code: 'CRV02', message: 'hidden' };
    const res = await create();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'LISTING_HIDDEN' });
  });

  it('reports any other failure as a failure', async () => {
    state.refusal = { code: '08006', message: 'connection failure' };
    expect((await create()).status).toBe(500);
  });
});
