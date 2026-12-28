import { addDays } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeRazorpaySubscriptions,
  stubRazorpayKeys,
} from '@/test/fake-razorpay-subscriptions';
import { cancelQueuedSubscriptions } from '@/lib/billing/deleted-workspace-subscriptions';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { memorySupabase } from '@/test/memory-supabase';
import { workspaceDeletionDatabase } from '@/test/workspace-deletion-database';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  claims: null as Record<string, unknown> | null,
  deletedLogins: [] as string[],
  relocated: [] as unknown[],
  failingTable: null as string | null,
  refusal: null as { code: string; message: string } | null,
  answerLost: false,
  relocationFails: false,
  deferred: [] as (() => unknown)[],
  loginDeleteError: null as { message: string } | null,
}));
const removeAccountContactPhotos = vi.hoisted(() => vi.fn());

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => unknown) => state.deferred.push(task),
}));

vi.mock('@/lib/contacts/photo-storage', () => ({ removeAccountContactPhotos }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...memorySupabase(state.tables, {
      remove_account_member: (args) => {
        if (state.relocationFails) throw new Error('relocation failed');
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
    const db = workspaceDeletionDatabase(state.tables, {
      refusal: state.refusal,
      answerLost: state.answerLost,
    });
    return {
      rpc: db.rpc,
      from: (table: string) => {
        if (table !== state.failingTable) return db.from(table);
        const failing = {
          select: () => failing,
          eq: () => failing,
          neq: async () => ({ data: null, error: { message: 'down' } }),
          limit: async () => ({ data: null, error: { message: 'down' } }),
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
  state.refusal = null;
  state.answerLost = false;
  __resetRateLimitForTests();
  state.relocationFails = false;
  state.deferred = [];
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

describe('[ACC-040] the audit log of a workspace its owner deletes', () => {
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
    '[ACC-040] records who deleted an %s workspace, and no email address',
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

  it('[ACC-040] leaves out a workspace name that is an email address', async () => {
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

  it('[ACC-040] records nothing when the workspace could not be deleted', async () => {
    state.refusal = { code: '23503', message: 'still referenced' };

    expect((await remove()).status).toBe(500);

    expect(state.tables.account_lifecycle_log).toEqual([]);
    expect(state.deletedLogins).toEqual([]);
  });

  it('[ACC-040] still deletes the account when the row cannot be written', async () => {
    state.failingTable = 'account_lifecycle_log';

    expect((await remove()).status).toBe(200);

    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-040] records nothing when a member deletes only their login', async () => {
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

describe('[ACC-031] a login that is also an owner portal user', () => {
  const consents = () =>
    state.tables.contacts.map((row) => [row.id, row.owner_digest_consent]);

  beforeEach(() => {
    state.tables.profiles = [
      profile('user-1', 'agent'),
      profile('owner-of-a', 'owner'),
    ];
    state.tables.den_users = [{ id: 'den-1', auth_user_id: 'user-1' }];
    state.tables.den_contact_links = [
      { den_user_id: 'den-1', contact_id: 'linked', status: 'active' },
      { den_user_id: 'den-1', contact_id: 'revoked', status: 'revoked' },
      { den_user_id: 'den-2', contact_id: 'other', status: 'active' },
    ];
    state.tables.contacts = ['linked', 'revoked', 'other'].map((id) => ({
      id,
      owner_digest_consent: 'granted',
    }));
  });

  it('[ACC-031] deletes the login and stops the digests of the owner it was linked to', async () => {
    const res = await remove();

    expect(res.status).toBe(200);
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(consents()).toEqual([
      ['linked', 'declined'],
      ['revoked', 'granted'],
      ['other', 'granted'],
    ]);
  });

  it('[ACC-031] does the same for a workspace owner', async () => {
    state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-1' }];
    state.tables.profiles = [profile('user-1', 'owner')];

    expect((await remove()).status).toBe(200);
    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(consents()[0]).toEqual(['linked', 'declined']);
  });

  it('[ACC-031] leaves the digests on when the login is not deleted', async () => {
    state.loginDeleteError = { message: 'Database error deleting user' };

    expect((await remove()).status).toBe(500);
    expect(consents()[0]).toEqual(['linked', 'granted']);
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

  const razorpay = (
    options: Partial<Parameters<typeof fakeRazorpaySubscriptions>[0]> = {}
  ) => {
    const fake = fakeRazorpaySubscriptions({
      statuses: { sub_1: 'active' },
      ...options,
    });
    vi.stubGlobal('fetch', fake.fetchMock);
    return fake;
  };
  const runDeferred = async () => {
    for (const task of state.deferred) await task();
  };

  it('[BIL-006] cancels the subscription only once the workspace is gone', async () => {
    let accountsAtCancel = -1;
    const { cancelled } = razorpay({
      onCancel: () => (accountsAtCancel = state.tables.accounts.length),
    });

    const res = await remove();

    expect(res.status).toBe(200);
    expect(state.tables.accounts).toEqual([]);
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(cancelled).toEqual([]);

    await runDeferred();
    expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: false }]);
    expect(accountsAtCancel).toBe(0);
    expect(state.tables.subscription_cancellations).toEqual([]);
  });

  it.each([
    [
      'a referral ledger row in another workspace',
      {
        code: '23503',
        message:
          'violates foreign key constraint "credit_transactions_related_account_id_fkey"',
      },
    ],
    [
      'a client payment marked received',
      {
        code: '23000',
        message: 'A tranche with money received cannot be removed',
      },
    ],
    [
      'a statement timeout',
      {
        code: '57014',
        message: 'canceling statement due to statement timeout',
      },
    ],
  ])(
    '[BIL-006] leaves the subscription live when the delete is refused by %s',
    async (_label, refusal) => {
      state.refusal = refusal;
      const { cancelled, statuses } = razorpay();

      const res = await remove();
      await runDeferred();

      expect(res.status).toBe(500);
      expect(state.tables.accounts).toHaveLength(1);
      expect(state.tables.subscriptions).toHaveLength(1);
      expect(state.tables.subscription_cancellations ?? []).toEqual([]);
      expect(cancelled).toEqual([]);
      expect(statuses.sub_1).toBe('active');
      expect(state.deletedLogins).toEqual([]);
    }
  );

  it.each([
    ['teammates cannot be read', () => (state.failingTable = 'profiles')],
    ['a teammate cannot be moved', () => (state.relocationFails = true)],
  ])(
    '[BIL-006] leaves the subscription live when %s',
    async (_label, breakIt) => {
      breakIt();
      const { cancelled } = razorpay();

      const res = await remove();
      await runDeferred();

      expect(res.status).toBe(500);
      expect(state.tables.accounts).toHaveLength(1);
      expect(cancelled).toEqual([]);
    }
  );

  it('[BIL-006] still cancels when the workspace is gone but the login could not be deleted', async () => {
    state.loginDeleteError = { message: 'down' };
    const { cancelled } = razorpay();

    expect((await remove()).status).toBe(500);
    await runDeferred();

    expect(state.tables.accounts).toEqual([]);
    expect(cancelled).toHaveLength(1);
  });

  it('[BIL-006] keeps the subscription queued when Razorpay fails after the deletion', async () => {
    razorpay({ faults: { POST: 'unreachable' } });

    expect((await remove()).status).toBe(200);
    await runDeferred();

    expect(state.tables.subscriptions).toEqual([]);
    expect(state.tables.subscription_cancellations).toMatchObject([
      { account_id: 'acct-a', razorpay_subscription_id: 'sub_1', attempts: 1 },
    ]);
  });

  it('[BIL-006] cancels on the next cron run when the delete committed but its answer was lost', async () => {
    state.answerLost = true;
    const { cancelled } = razorpay();

    expect((await remove()).status).toBe(500);
    await runDeferred();
    expect(state.tables.accounts).toEqual([]);
    expect(cancelled).toEqual([]);

    await cancelQueuedSubscriptions(supabaseAdmin());
    expect(cancelled).toEqual([{ id: 'sub_1', atCycleEnd: false }]);
    expect(state.tables.subscription_cancellations).toEqual([]);

    expect((await remove()).status).toBe(200);
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(cancelled).toHaveLength(1);
  });

  it.each([
    ['raises the alarm for a plan renewed after a cancel', 'active', -40, 1],
    ['raises none for a plan ending with its cycle', 'canceled', -5, 0],
    ['raises none for one an admin then overrode', 'active', -5, 0],
  ])(
    '[BIL-006] %s when Razorpay will not cancel now',
    async (_label, status, canceledDaysAgo, alarms) => {
      const day = (days: number) => addDays(new Date(), days).toISOString();
      state.tables.subscriptions = [
        {
          account_id: 'acct-a',
          razorpay_subscription_id: 'sub_1',
          status,
          canceled_at: day(canceledDaysAgo),
          current_period_start: day(-30),
          current_period_end: day(300),
        },
      ];
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      razorpay({ endingWithCycle: ['sub_1'] });

      expect((await remove()).status).toBe(200);
      await runDeferred();

      expect(state.tables.subscription_cancellations).toHaveLength(1);
      expect(
        vi
          .mocked(console.error)
          .mock.calls.filter(([text]) => String(text).includes('can still'))
      ).toHaveLength(alarms);
    }
  );

  it('[BIL-006] deletes the workspace and cancels once when the request is sent twice', async () => {
    const { cancelled } = razorpay();

    const [first, second] = await Promise.all([remove(), remove()]);
    await Promise.all(state.deferred.map((task) => task()));

    expect([first.status, second.status]).toContain(200);
    expect(state.tables.accounts).toEqual([]);
    expect(cancelled).toHaveLength(1);
    expect(state.tables.subscription_cancellations).toEqual([]);
  });

  it.each(['unreachable', 'refused'] as const)(
    '[BIL-006] changes nothing and says why when Razorpay is %s before the deletion',
    async (fault) => {
      const { cancelled } = razorpay({ faults: { GET: fault } });

      const res = await remove();

      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('Nothing was deleted');
      expect(state.tables.accounts).toHaveLength(1);
      expect(state.tables.profiles).toHaveLength(2);
      expect(state.relocated).toEqual([]);
      expect(state.deletedLogins).toEqual([]);
      expect(cancelled).toEqual([]);
    }
  );

  it.each([
    ['is deleted', false, 200],
    ['cannot be deleted', true, 500],
  ])(
    '[BIL-006] leaves the subscription alone when only a member’s login goes and it %s',
    async (_label, loginDeletionFails, status) => {
      state.tables.accounts = [{ id: 'acct-a', owner_user_id: 'user-2' }];
      state.tables.profiles = [
        profile('user-1', 'agent'),
        profile('user-2', 'owner'),
      ];
      state.loginDeleteError = loginDeletionFails ? { message: 'down' } : null;
      const { fetchMock } = razorpay();

      expect((await remove()).status).toBe(status);
      await runDeferred();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(state.tables.accounts).toHaveLength(1);
      expect(state.tables.subscriptions).toHaveLength(1);
      expect(state.tables.subscription_cancellations ?? []).toEqual([]);
    }
  );
});
