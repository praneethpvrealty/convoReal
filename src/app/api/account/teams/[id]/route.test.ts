import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  orgRole: 'org_leader',
  deleted: [] as unknown[][],
}));

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  getCurrentAccount: async () => ({
    userId: 'user-1',
    accountId: 'acct-a',
    orgRole: state.orgRole,
    supabase: {
      from: () => ({
        delete: () => {
          const filters: unknown[] = [];
          const builder = {
            eq: (...filter: unknown[]) => {
              filters.push(filter);
              return builder;
            },
            select: async () => {
              state.deleted.push(filters);
              return { data: [{ id: 'team-1' }], error: null };
            },
          };
          return builder;
        },
      }),
    },
  }),
}));

import { DELETE } from './route';

const remove = () =>
  DELETE(
    new NextRequest('http://test/api/account/teams/team-1', {
      method: 'DELETE',
    }),
    { params: Promise.resolve({ id: 'team-1' }) }
  );

beforeEach(() => {
  state.deleted = [];
});

describe('[ACC-033] DELETE /api/account/teams/[id]', () => {
  it.each(['org_leader', 'org_coordinator', 'org_agent'])(
    'refuses an %s',
    async (role) => {
      state.orgRole = role;
      const res = await remove();
      expect(res.status).toBe(403);
      expect(state.deleted).toEqual([]);
    }
  );

  it('lets the owner delete a team of their workspace', async () => {
    state.orgRole = 'org_manager';
    const res = await remove();
    expect(res.status).toBe(204);
    expect(state.deleted).toEqual([
      [
        ['id', 'team-1'],
        ['account_id', 'acct-a'],
      ],
    ]);
  });
});
