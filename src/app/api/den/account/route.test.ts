import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  user: null as { id: string } | null,
  deletedLogins: [] as string[],
  failing: null as { table: string; verb: 'select' | 'delete' } | null,
  loginDeleteError: null as { message: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.tables);
    return {
      from: (table: string) => {
        const real = db.from(table);
        const failing = state.failing;
        if (failing?.table !== table) return real;
        const down = { data: null, error: { message: 'down' } };
        const broken = {
          eq: () => broken,
          limit: () => broken,
          then: (resolve: (value: typeof down) => unknown) =>
            Promise.resolve(down).then(resolve),
        };
        return { ...real, [failing.verb]: () => broken };
      },
      auth: {
        admin: {
          deleteUser: async (id: string) => {
            if (state.loginDeleteError) {
              return { error: state.loginDeleteError };
            }
            state.deletedLogins.push(id);
            state.tables.den_users = state.tables.den_users.filter(
              (row) => row.auth_user_id !== id
            );
            return { error: null };
          },
        },
      },
    };
  },
}));

import { DELETE } from './route';

const remove = (body: unknown = { confirm: 'DELETE' }) =>
  DELETE(
    new Request('http://test/api/den/account', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({}) }
  );

const consents = () =>
  state.tables.contacts.map((row) => row.owner_digest_consent);

const STAFF: [string, Record<string, Row[]>][] = [
  [
    'an owner of a workspace',
    {
      accounts: [{ id: 'acct-a', owner_user_id: 'user-1' }],
      profiles: [{ id: 'p-1', user_id: 'user-1', account_id: 'acct-a' }],
    },
  ],
  [
    'a teammate',
    {
      accounts: [{ id: 'acct-a', owner_user_id: 'user-2' }],
      profiles: [{ id: 'p-1', user_id: 'user-1', account_id: 'acct-a' }],
    },
  ],
  [
    'a workspace owner whose profile is missing',
    {
      accounts: [{ id: 'acct-a', owner_user_id: 'user-1' }],
      profiles: [],
    },
  ],
];

beforeEach(() => {
  state.tables = {
    accounts: [{ id: 'acct-a', owner_user_id: 'user-2' }],
    profiles: [{ id: 'p-2', user_id: 'user-2', account_id: 'acct-a' }],
    den_users: [
      { id: 'den-1', auth_user_id: 'user-1', phone: '+919900277111' },
      { id: 'den-2', auth_user_id: 'user-9', phone: '+919900277999' },
    ],
    den_contact_links: [
      {
        id: 'link-1',
        den_user_id: 'den-1',
        account_id: 'acct-a',
        contact_id: 'contact-1',
        status: 'active',
      },
    ],
    contacts: [
      { id: 'contact-1', owner_digest_consent: 'granted' },
      { id: 'contact-2', owner_digest_consent: 'granted' },
    ],
  };
  state.user = { id: 'user-1' };
  state.deletedLogins = [];
  state.failing = null;
  state.loginDeleteError = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('[ACC-031] deleting a Portfolio account whose login is also staff', () => {
  it.each(STAFF)(
    '[ACC-031] removes only the Portfolio side for %s',
    async (_label, staff) => {
      Object.assign(state.tables, structuredClone(staff));

      const res = await remove();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, loginKept: true });
      expect(state.deletedLogins).toEqual([]);
      expect(state.tables.den_users.map((row) => row.id)).toEqual(['den-2']);
      expect(state.tables.accounts).toEqual(staff.accounts);
      expect(state.tables.profiles).toEqual(staff.profiles);
      expect(consents()).toEqual(['declined', 'granted']);
    }
  );

  it('[ACC-031] reports a Portfolio account that could not be removed', async () => {
    Object.assign(state.tables, structuredClone(STAFF[0][1]));
    state.failing = { table: 'den_users', verb: 'delete' };

    const res = await remove();

    expect(res.status).toBe(500);
    expect(state.deletedLogins).toEqual([]);
    expect(state.tables.den_users).toHaveLength(2);
  });

  it.each(['profiles', 'accounts'])(
    '[ACC-031] changes nothing when the %s check cannot be read',
    async (table) => {
      state.failing = { table, verb: 'select' };

      const res = await remove();

      expect(res.status).toBe(500);
      expect(state.deletedLogins).toEqual([]);
      expect(state.tables.den_users).toHaveLength(2);
      expect(consents()).toEqual(['granted', 'granted']);
    }
  );
});

describe('[ACC-031] deleting a Portfolio account that is only a Portfolio account', () => {
  it('[ACC-031] deletes the login, and the Portfolio side goes with it', async () => {
    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, loginKept: false });
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(state.tables.den_users.map((row) => row.id)).toEqual(['den-2']);
    expect(consents()).toEqual(['declined', 'granted']);
  });

  it('[ACC-031] keeps the Portfolio side when the login cannot be deleted, so a retry works', async () => {
    state.loginDeleteError = { message: 'Database error deleting user' };

    expect((await remove()).status).toBe(500);
    expect(state.tables.den_users).toHaveLength(2);

    state.loginDeleteError = null;
    expect((await remove()).status).toBe(200);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-031] needs the typed confirmation and a session', async () => {
    expect((await remove({})).status).toBe(400);
    state.user = null;
    expect((await remove()).status).toBe(401);
    expect(state.deletedLogins).toEqual([]);
    expect(state.tables.den_users).toHaveLength(2);
  });
});
