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
  supabaseAdmin: () => ({
    ...workspaceDeletionDatabase(state.tables, { refusal: state.refusal }),
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          state.deletedLogins.push(id);
          return { error: null };
        },
      },
    },
  }),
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

  it('[ACC-030] records the admin and every member in the audit log', async () => {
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
