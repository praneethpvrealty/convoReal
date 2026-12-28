import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  claims: null as Record<string, unknown> | null,
  deletedLogins: [] as string[],
  relocated: [] as unknown[],
  failingTable: null as string | null,
  loginDeleteError: null as { message: string } | null,
}));
const removeAccountContactPhotos = vi.hoisted(() => vi.fn());

vi.mock('@/lib/contacts/photo-storage', () => ({ removeAccountContactPhotos }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...memorySupabase(state.tables, {
      remove_account_member: (args) => {
        state.relocated.push(args.p_user_id);
        state.tables.profiles = state.tables.profiles.filter(
          (row) => row.user_id !== args.p_user_id
        );
        return 'acct-relocated';
      },
    }),
    auth: {
      getClaims: async () => ({ data: { claims: state.claims }, error: null }),
      getUser: async () => {
        throw new Error('the token is verified locally');
      },
    },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.tables);
    return {
      from: (table: string) => {
        if (table !== state.failingTable) return db.from(table);
        const failing = {
          select: () => failing,
          eq: () => failing,
          limit: async () => ({ data: null, error: { message: 'down' } }),
          delete: () => ({
            eq: async () => ({ error: { message: 'down' } }),
          }),
          insert: async () => ({ error: { message: 'down' } }),
        };
        return failing;
      },
      auth: {
        admin: {
          deleteUser: async (id: string) => {
            if (state.loginDeleteError) {
              return { error: state.loginDeleteError };
            }
            state.deletedLogins.push(id);
            state.tables.profiles = state.tables.profiles.filter(
              (row) => row.user_id !== id
            );
            return { error: null };
          },
        },
      },
    };
  },
}));

import { DELETE } from './route';

const UNVERIFIED = {
  sub: 'user-1',
  phone: '',
  user_metadata: { phone_verified: false },
};

const profile = (userId: string, role: string, extra: Row = {}): Row => ({
  id: `profile-${userId}`,
  user_id: userId,
  account_id: 'acct-a',
  account_role: role,
  org_role: role === 'owner' ? 'org_manager' : 'org_agent',
  is_read_only: false,
  phone: null,
  account: { id: 'acct-a', name: 'Test account', status: 'active' },
  ...extra,
});

const remove = (body: unknown = { confirm: 'DELETE' }) =>
  DELETE(
    new Request('http://test/api/account/delete', {
      method: 'DELETE',
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  state.tables = {
    accounts: [{ id: 'acct-a', owner_user_id: 'owner-of-a' }],
    profiles: [],
    den_users: [],
    buyer_users: [],
    account_lifecycle_log: [],
  };
  state.claims = UNVERIFIED;
  state.deletedLogins = [];
  state.relocated = [];
  state.failingTable = null;
  state.loginDeleteError = null;
  removeAccountContactPhotos.mockClear();
});

describe('[ACC-020] deleting a login whose phone was never verified', () => {
  it('[ACC-020] deletes an owner with their workspace', async () => {
    state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-1' }];
    state.tables.profiles = [
      profile('user-1', 'owner'),
      profile('user-2', 'agent'),
    ];

    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workspaceDeleted: true });
    expect(state.relocated).toEqual(['user-2']);
    expect(removeAccountContactPhotos).toHaveBeenCalledExactlyOnceWith(
      'acct-a'
    );
    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-020] deletes a member and keeps the workspace', async () => {
    state.tables.profiles = [
      profile('user-1', 'agent'),
      profile('owner-of-a', 'owner'),
    ];

    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workspaceDeleted: false });
    expect(state.tables.accounts).toHaveLength(1);
    expect(state.tables.profiles.map((row) => row.user_id)).toEqual([
      'owner-of-a',
    ]);
    expect(removeAccountContactPhotos).not.toHaveBeenCalled();
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-020] deletes a login that has no profile row', async () => {
    const res = await remove();

    expect(removeAccountContactPhotos).not.toHaveBeenCalled();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workspaceDeleted: false });
    expect(state.tables.accounts).toHaveLength(1);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it.each([
    ['a profile with no account', 'profiles', { user_id: 'user-1' }],
    ['a workspace it owns', 'accounts', { owner_user_id: 'user-1' }],
    ['an owner portal identity', 'den_users', { auth_user_id: 'user-1' }],
    ['a buyer portal identity', 'buyer_users', { auth_user_id: 'user-1' }],
  ])(
    '[ACC-020] refuses a login with no linked profile that still has %s',
    async (_label, table, row) => {
      state.tables[table].push({ id: 'left-behind', ...row });

      const res = await remove();

      expect(res.status).toBe(403);
      expect(state.deletedLogins).toEqual([]);
    }
  );

  it.each(['profiles', 'accounts', 'den_users', 'buyer_users'])(
    '[ACC-020] deletes nothing when the %s check cannot be read',
    async (table) => {
      state.failingTable = table;

      const res = await remove();

      expect(res.status).toBe(500);
      expect(state.deletedLogins).toEqual([]);
    }
  );

  it('[ACC-020] needs the typed confirmation, profile or not', async () => {
    expect((await remove({})).status).toBe(400);
    state.tables.profiles = [profile('user-1', 'agent')];
    expect((await remove({})).status).toBe(400);
    expect(state.deletedLogins).toEqual([]);
  });

  it('[ACC-020] refuses a caller with no session', async () => {
    state.claims = null;
    expect((await remove()).status).toBe(401);
    expect(state.deletedLogins).toEqual([]);
  });
});

describe('[ACC-029] deleting an account whose workspace is archived', () => {
  const archived = {
    account: { id: 'acct-a', name: 'Test account', status: 'archived' },
  };

  it('[ACC-029] deletes an owner with their workspace and moves teammates out first', async () => {
    state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-1' }];
    state.tables.profiles = [
      profile('user-1', 'owner', archived),
      profile('user-2', 'agent', archived),
    ];

    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workspaceDeleted: true });
    expect(state.relocated).toEqual(['user-2']);
    expect(removeAccountContactPhotos).toHaveBeenCalledExactlyOnceWith(
      'acct-a'
    );
    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-029] deletes only the login of a member and keeps the workspace', async () => {
    state.tables.profiles = [
      profile('user-1', 'agent', archived),
      profile('owner-of-a', 'owner', archived),
    ];

    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workspaceDeleted: false });
    expect(state.tables.accounts).toHaveLength(1);
    expect(state.relocated).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-029] still needs the typed confirmation and a writable owner', async () => {
    state.tables.profiles = [profile('user-1', 'owner', archived)];
    expect((await remove({})).status).toBe(400);

    state.tables.profiles = [
      profile('user-1', 'owner', { ...archived, is_read_only: true }),
    ];
    expect((await remove()).status).toBe(403);

    expect(state.tables.accounts).toHaveLength(1);
    expect(state.deletedLogins).toEqual([]);
  });
});

describe('[ACC-030] the audit log of a workspace its owner deletes', () => {
  beforeEach(() => {
    state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-1' }];
    state.tables.profiles = [
      profile('user-1', 'owner', { email: 'owner@example.com' }),
      profile('user-2', 'agent', { email: 'agent@example.com' }),
    ];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['active', 'archived'])(
    '[ACC-030] records who deleted an %s workspace, and no email address',
    async (status) => {
      state.tables.profiles[0].account = {
        id: 'acct-a',
        name: 'Test account',
        status,
      };

      expect((await remove()).status).toBe(200);

      expect(state.tables.account_lifecycle_log).toEqual([
        expect.objectContaining({
          account_id: 'acct-a',
          actor_user_id: 'user-1',
          action: 'deleted',
          snapshot: {
            name: 'Test account',
            member_count: 2,
            owner_user_id: 'user-1',
            deleted_by: 'owner',
          },
        }),
      ]);
    }
  );

  it('[ACC-030] leaves out a workspace name that is an email address', async () => {
    state.tables.profiles[0].account = {
      id: 'acct-a',
      name: 'owner@example.com',
      status: 'active',
    };

    expect((await remove()).status).toBe(200);

    const [row] = state.tables.account_lifecycle_log;
    expect(row.snapshot).toMatchObject({ name: null });
    expect(JSON.stringify(row)).not.toContain('@');
  });

  it('[ACC-030] records nothing when the workspace could not be deleted', async () => {
    state.failingTable = 'accounts';

    expect((await remove()).status).toBe(500);

    expect(state.tables.account_lifecycle_log).toEqual([]);
    expect(state.deletedLogins).toEqual([]);
  });

  it('[ACC-030] still deletes the account when the row cannot be written', async () => {
    state.failingTable = 'account_lifecycle_log';

    expect((await remove()).status).toBe(200);

    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-030] records nothing when a member deletes only their login', async () => {
    state.tables.profiles = [profile('user-1', 'agent')];

    expect((await remove()).status).toBe(200);

    expect(state.tables.account_lifecycle_log).toEqual([]);
  });
});

describe('[ACC-027] a member whose login cannot be deleted', () => {
  it('[ACC-027] keeps their profile, so they are not left without a workspace', async () => {
    state.tables.profiles = [
      profile('user-1', 'agent'),
      profile('owner-of-a', 'owner'),
    ];
    state.loginDeleteError = { message: 'Database error deleting user' };

    const res = await remove();

    expect(res.status).toBe(500);
    expect(state.deletedLogins).toEqual([]);
    expect(state.tables.profiles.map((row) => row.user_id)).toEqual([
      'user-1',
      'owner-of-a',
    ]);

    state.loginDeleteError = null;
    expect((await remove()).status).toBe(200);
    expect(state.tables.profiles.map((row) => row.user_id)).toEqual([
      'owner-of-a',
    ]);
  });
});

describe('[BIL-006] deleting a workspace that pays through Razorpay', () => {
  beforeEach(() => {
    state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-1' }];
    state.tables.profiles = [
      profile('user-1', 'owner'),
      profile('user-2', 'agent'),
    ];
    state.tables.subscriptions = [
      { account_id: 'acct-a', razorpay_subscription_id: 'sub_1' },
    ];
    stubRazorpayKeys();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[BIL-006] cancels the subscription before a teammate is moved or a row deleted', async () => {
    let atCancel: unknown;
    const { fetchMock, cancelled } = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
      onCancel: () =>
        (atCancel = {
          accounts: state.tables.accounts.length,
          relocated: state.relocated.length,
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await remove();

    expect(res.status).toBe(200);
    expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: false }]);
    expect(atCancel).toEqual({ accounts: 1, relocated: 0 });
    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it.each(['unreachable', 'refused'] as const)(
    '[BIL-006] changes nothing and says why when the cancel is %s',
    async (fault) => {
      const { fetchMock } = fakeRazorpaySubscriptions({
        statuses: { sub_1: 'active' },
        faults: { POST: fault },
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await remove();

      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('Nothing was deleted');
      expect(state.tables.accounts).toHaveLength(1);
      expect(state.tables.profiles).toHaveLength(2);
      expect(state.relocated).toEqual([]);
      expect(state.deletedLogins).toEqual([]);
    }
  );

  it('[BIL-006] leaves the subscription alone when a member deletes only their login', async () => {
    state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-2' }];
    state.tables.profiles = [
      profile('user-1', 'agent'),
      profile('user-2', 'owner'),
    ];
    const { fetchMock } = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
    });
    vi.stubGlobal('fetch', fetchMock);

    expect((await remove()).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
