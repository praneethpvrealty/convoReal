import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  orgRole: 'org_leader',
  hasTeams: true,
  inserted: [] as unknown[],
}));

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  getCurrentAccount: async () => ({
    userId: 'user-1',
    accountId: 'acct-a',
    orgRole: state.orgRole,
    supabase: {
      from: (table: string) =>
        table === 'account_plan_limits'
          ? {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: { has_teams: state.hasTeams },
                    error: null,
                  }),
                }),
              }),
            }
          : {
              insert: (row: Record<string, unknown>) => {
                state.inserted.push(row);
                return {
                  select: () => ({
                    single: async () => ({
                      data: { id: 'team-1', ...row },
                      error: null,
                    }),
                  }),
                };
              },
            },
    },
  }),
}));

import { POST } from './route';

const create = () =>
  POST(
    new Request('http://test/api/account/teams', {
      method: 'POST',
      body: JSON.stringify({ name: ' North ' }),
    })
  );

beforeEach(() => {
  state.hasTeams = true;
  state.inserted = [];
});

describe('[BIL-008] POST /api/account/teams', () => {
  it.each(['org_manager', 'org_leader'])(
    'creates a team for an %s whose plan has teams',
    async (role) => {
      state.orgRole = role;
      const res = await create();
      expect(res.status).toBe(201);
      expect(state.inserted).toEqual([{ account_id: 'acct-a', name: 'North' }]);
    }
  );

  it.each(['org_manager', 'org_leader'])(
    'asks an %s to upgrade when the plan has no teams',
    async (role) => {
      state.orgRole = role;
      state.hasTeams = false;
      const res = await create();
      expect(res.status).toBe(402);
      expect(await res.json()).toEqual({
        error: 'Teams require the Team plan or higher',
        upgradeRequired: 'team',
      });
      expect(state.inserted).toEqual([]);
    }
  );

  it.each(['org_coordinator', 'org_agent'])('refuses an %s', async (role) => {
    state.orgRole = role;
    const res = await create();
    expect(res.status).toBe(403);
    expect(state.inserted).toEqual([]);
  });
});
