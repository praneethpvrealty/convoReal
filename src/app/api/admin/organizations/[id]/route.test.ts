import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { workspaceDeletionDatabase } from '@/test/workspace-deletion-database';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  deletedLogins: [] as string[],
  refusal: null as { code: string; message: string } | null,
  failingTable: null as string | null,
  refusedLogin: null as string | null,
  deferred: [] as (() => unknown)[],
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => unknown) => state.deferred.push(task),
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => ({ userId: 'admin-1' }),
}));
vi.mock('@/lib/contacts/photo-storage', () => ({
  removeAccountContactPhotos: async () => undefined,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = workspaceDeletionDatabase(state.tables, {
      refusal: state.refusal,
    });
    return {
      ...db,
      from: (table: string) => {
        if (table !== state.failingTable) return db.from(table);
        const failing = {
          select: () => failing,
          eq: () => failing,
          limit: async () => ({ data: null, error: { message: 'down' } }),
        };
        return failing;
      },
      auth: {
        admin: {
          deleteUser: async (id: string) => {
            if (id === state.refusedLogin) {
              return { error: { message: 'Database error deleting user' } };
            }
            state.deletedLogins.push(id);
            return { error: null };
          },
        },
      },
    };
  },
}));

import { DELETE } from './route';

const remove = () =>
  DELETE(new Request('http://test', { method: 'DELETE' }), {
    params: Promise.resolve({ id: 'acct-a' }),
  });

beforeEach(() => {
  state.tables = {
    accounts: [{ id: 'acct-a', name: 'Test account', status: 'archived' }],
    profiles: [{ user_id: 'user-1', account_id: 'acct-a', email: null }],
    subscriptions: [
      { account_id: 'acct-a', razorpay_subscription_id: 'sub_1' },
    ],
    subscription_events: [],
    account_lifecycle_log: [],
  };
  state.deletedLogins = [];
  state.refusal = null;
  state.failingTable = null;
  state.refusedLogin = null;
  state.deferred = [];
  stubRazorpayKeys();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DELETE /api/admin/organizations/[id]', () => {
  it('[BIL-006] cancels the subscription only once the workspace is gone', async () => {
    let accountsAtCancel = -1;
    const { fetchMock, cancelled } = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
      onCancel: () => (accountsAtCancel = state.tables.accounts.length),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await remove();

    expect(res.status).toBe(200);
    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(cancelled).toEqual([]);

    for (const task of state.deferred) await task();
    expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: false }]);
    expect(accountsAtCancel).toBe(0);
    expect(state.tables.subscription_cancellations).toEqual([]);
  });

  it('[BIL-006] leaves the subscription live when the database refuses the delete', async () => {
    state.refusal = {
      code: '23503',
      message:
        'violates foreign key constraint "credit_transactions_related_account_id_fkey"',
    };
    const { fetchMock, cancelled } = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
    });
    vi.stubGlobal('fetch', fetchMock);

    expect((await remove()).status).toBe(500);
    for (const task of state.deferred) await task();

    expect(state.tables.accounts).toHaveLength(1);
    expect(state.tables.subscriptions).toHaveLength(1);
    expect(state.tables.subscription_cancellations ?? []).toEqual([]);
    expect(cancelled).toEqual([]);
    expect(state.deletedLogins).toEqual([]);
  });

  it('[ACC-040] records the admin and every member in the audit log', async () => {
    state.tables.subscriptions = [];
    state.tables.profiles[0].account_role = 'owner';

    expect((await remove()).status).toBe(200);

    expect(state.tables.account_lifecycle_log).toEqual([
      expect.objectContaining({
        account_id: 'acct-a',
        actor_user_id: 'admin-1',
        action: 'deleted',
        snapshot: {
          name: 'Test account',
          member_count: 1,
          members: [{ user_id: 'user-1', role: 'owner', email: null }],
        },
      }),
    ]);
  });

  it.each(['unreachable', 'refused'] as const)(
    '[BIL-006] deletes and logs nothing when Razorpay is %s before the deletion',
    async (fault) => {
      const { fetchMock } = fakeRazorpaySubscriptions({
        statuses: { sub_1: 'active' },
        faults: { GET: fault },
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await remove();

      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('Nothing was deleted');
      expect(state.tables.accounts).toHaveLength(1);
      expect(state.tables.account_lifecycle_log).toEqual([]);
      expect(state.deletedLogins).toEqual([]);
    }
  );

  it('[BIL-006] cancels nothing for a workspace that is not archived', async () => {
    state.tables.accounts[0].status = 'active';
    const { fetchMock } = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
    });
    vi.stubGlobal('fetch', fetchMock);

    expect((await remove()).status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('[ACC-031] a member whose login has another use', () => {
  const member = (userId: string) => ({
    user_id: userId,
    account_id: 'acct-a',
    email: null,
  });

  beforeEach(() => {
    state.tables.subscriptions = [];
    state.tables.accounts[0].owner_user_id = 'owner-of-a';
    state.tables.profiles = [member('owner-of-a'), member('user-1')];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('[ACC-031] deletes the login of every member who has none', async () => {
    const res = await remove();

    expect(await res.json()).toMatchObject({
      membersRemoved: 2,
      loginsDeleted: 2,
    });
    expect(state.deletedLogins).toEqual(['owner-of-a', 'user-1']);
  });

  it.each([
    ['an owner portal user', 'den_users', { auth_user_id: 'user-1' }],
    ['a buyer', 'buyer_users', { auth_user_id: 'user-1' }],
    ['the owner of another workspace', 'accounts', { owner_user_id: 'user-1' }],
    [
      'already in another workspace',
      'profiles',
      { user_id: 'user-1', account_id: 'acct-b' },
    ],
  ])('[ACC-031] keeps the login of %s', async (_who, table, use) => {
    const row = { id: 'other-use', ...use };
    (state.tables[table] ??= []).push(row);

    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      membersRemoved: 2,
      loginsDeleted: 1,
    });
    expect(state.tables.accounts.some((a) => a.id === 'acct-a')).toBe(false);
    expect(state.deletedLogins).toEqual(['owner-of-a']);
    expect(state.tables[table]).toEqual([row]);
  });

  it("[ACC-031] keeps the workspace owner's login too", async () => {
    state.tables.buyer_users = [{ id: 'b', auth_user_id: 'owner-of-a' }];

    expect((await remove()).status).toBe(200);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it.each(['den_users', 'buyer_users'])(
    '[ACC-031] keeps every login when %s cannot be read',
    async (table) => {
      state.failingTable = table;

      const res = await remove();

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        membersRemoved: 2,
        loginsDeleted: 0,
      });
      expect(state.tables.accounts).toEqual([]);
      expect(state.deletedLogins).toEqual([]);
    }
  );

  it('[ACC-031] goes on to the next member when a login cannot be deleted', async () => {
    state.refusedLogin = 'owner-of-a';

    const res = await remove();

    expect(await res.json()).toMatchObject({
      membersRemoved: 2,
      loginsDeleted: 1,
    });
    expect(state.deletedLogins).toEqual(['user-1']);
  });
});
