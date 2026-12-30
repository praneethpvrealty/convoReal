import { describe, expect, it } from 'vitest';
import {
  prepareSmokeAccount,
  resetSmokeWallet,
  smokeIdentity,
} from '../../../e2e/support/ai-smoke-account.mjs';

type Row = Record<string, unknown>;

const TEST = {
  ...smokeIdentity({}),
  email: 'smoke@example.test',
  phone: '+910000000099',
};
const SMOKE = { userId: 'login-1', accountId: 'ws-1' };

const login = (over: Row = {}): Row => ({
  id: 'login-1',
  email: TEST.email,
  phone: '910000000099',
  user_metadata: { full_name: TEST.name, beta_invite: 'daily-ai-smoke-abc' },
  ...over,
});
const strangers = Array.from({ length: 1500 }, (_, n) => ({
  id: `other-${n}`,
  email: `other-${n}@example.test`,
}));

function fakeAdmin(
  users: Row[] = [login()],
  seed: Record<string, Row[]> = {},
  faults: { table?: string; page?: number; joins?: string } = {}
) {
  const tables: Record<string, Row[]> = {
    accounts: [{ id: 'ws-1', name: TEST.name, owner_user_id: 'login-1' }],
    profiles: [{ id: 'p-1', user_id: 'login-1', account_id: 'ws-1' }],
    den_users: [],
    buyer_users: [],
    whatsapp_config: [],
    credit_wallets: [{ account_id: 'ws-1' }, { account_id: 'real' }],
    credit_transactions: [
      { id: 'c-1', account_id: 'ws-1' },
      { id: 'c-2', account_id: 'real' },
    ],
    ...seed,
  };
  const logins = [...users];
  const writes: string[] = [];
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let verb = '';
    const run = () => {
      if (faults.table === table) {
        return { data: null, error: { message: `${table} unavailable` } };
      }
      const rows = (tables[table] ?? []).filter((row) =>
        filters.every((f) => f(row))
      );
      if (verb) {
        writes.push(
          `${verb} ${table} ${rows.map((r) => r.account_id).join()}`.trim()
        );
      }
      return { data: rows, error: null };
    };
    const write = (name: string) => () => {
      verb = name;
      return query;
    };
    const query = {
      select: () => query,
      limit: () => query,
      delete: write('delete'),
      update: write('update'),
      insert: write('insert'),
      upsert: (row: Row) => {
        writes.push(`upsert ${table} ${row.account_id}`);
        return query;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return query;
      },
      ilike: (column: string, pattern: string) => {
        const re = new RegExp(`^${pattern.replace(/%/g, '.*')}$`);
        filters.push((row) => re.test(String(row[column] ?? '')));
        return query;
      },
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve),
    };
    return query;
  };
  const admin = {
    from,
    rpc: async () => ({ data: 'hash', error: null }),
    auth: {
      admin: {
        listUsers: async ({
          page,
          perPage,
        }: {
          page: number;
          perPage: number;
        }) =>
          faults.page === page
            ? { data: { users: [] }, error: { message: 'list failed' } }
            : {
                data: {
                  users: logins.slice((page - 1) * perPage, page * perPage),
                  total: logins.length,
                },
                error: null,
              },
        getUserById: async (id: string) => {
          const user = logins.find((u) => u.id === id) ?? null;
          return { data: { user }, error: user ? null : { message: 'gone' } };
        },
        updateUserById: async (id: string) => {
          writes.push(`password ${id}`);
          return { data: { user: { id } }, error: null };
        },
        createUser: async (input: Row) => {
          const user: Row = { ...input, id: 'login-new' };
          logins.push(user);
          writes.push('create login');
          const accountId = faults.joins ?? 'ws-new';
          if (!faults.joins) {
            tables.accounts.push({
              id: accountId,
              name: TEST.name,
              owner_user_id: user.id,
            });
          }
          tables.profiles.push({
            id: 'p-new',
            user_id: user.id,
            account_id: accountId,
          });
          return { data: { user }, error: null };
        },
      },
    },
  };
  return { admin, tables, writes };
}

describe('preparing the AI billing smoke account', () => {
  it('reuses the test login, even beyond the first thousand', async () => {
    const { admin, writes } = fakeAdmin([...strangers, login()]);
    expect(await prepareSmokeAccount(admin, TEST)).toMatchObject(SMOKE);
    expect(writes).toEqual(['password login-1', 'upsert subscriptions ws-1']);
  });

  it('creates the login once when none exists', async () => {
    const { admin, writes } = fakeAdmin(strangers);
    expect(await prepareSmokeAccount(admin, TEST)).toMatchObject({
      userId: 'login-new',
      accountId: 'ws-new',
    });
    expect(writes).toEqual([
      'insert beta_invites',
      'create login',
      'upsert subscriptions ws-new',
    ]);
  });

  it('does not create a login whose phone a profile has', async () => {
    const { admin, writes } = fakeAdmin([], {
      profiles: [{ id: 'p', phone: '00000 00099' }],
    });
    await expect(prepareSmokeAccount(admin, TEST)).rejects.toThrow(
      'existing profile'
    );
    expect(writes).toEqual([]);
  });

  it('bills nothing when a new login joined another workspace', async () => {
    const { admin, writes } = fakeAdmin([], {}, { joins: 'real' });
    await expect(prepareSmokeAccount(admin, TEST)).rejects.toThrow(
      'does not own'
    );
    expect(writes.join()).not.toContain('subscriptions');
  });

  const refusals: [string, Parameters<typeof fakeAdmin>, string][] = [
    ['another phone', [[login({ phone: '91' })]], 'test phone'],
    ['another email', [[login({ email: 'x@example.test' })]], 'test email'],
    ['no test metadata', [[login({ user_metadata: {} })]], 'test name'],
    [
      'an ordinary invite',
      [
        [
          login({
            user_metadata: { full_name: TEST.name, beta_invite: 'CONVO-1' },
          }),
        ],
      ],
      'test invite',
    ],
    [
      'two matching logins on different pages',
      [[login(), ...strangers, login({ id: 'login-2', email: '' })]],
      '2 logins match',
    ],
    [
      'a workspace with another name',
      [
        undefined,
        {
          accounts: [{ id: 'ws-1', name: 'Real', owner_user_id: 'login-1' }],
        },
      ],
      'test name',
    ],
    [
      'a workspace it only joined',
      [undefined, { accounts: [] }],
      'does not own',
    ],
    [
      'no workspace',
      [undefined, { accounts: [], profiles: [] }],
      'no workspace of its own',
    ],
    [
      'another member',
      [
        undefined,
        {
          profiles: ['login-1', 'x'].map((id) => ({
            id,
            user_id: id,
            account_id: 'ws-1',
          })),
        },
      ],
      'other members',
    ],
    [
      'a connected WhatsApp number',
      [undefined, { whatsapp_config: [{ id: 'w', account_id: 'ws-1' }] }],
      'WhatsApp number',
    ],
    [
      'a failed later page',
      [[login(), ...strangers], {}, { page: 2 }],
      'page 2',
    ],
    [
      'a failed workspace read',
      [undefined, {}, { table: 'accounts' }],
      'unavailable',
    ],
  ];

  it.each(refusals)('writes nothing for %s', async (_name, world, message) => {
    const { admin, writes } = fakeAdmin(...world);
    await expect(prepareSmokeAccount(admin, TEST)).rejects.toThrow(message);
    expect(writes).toEqual([]);
  });
});

describe('resetting the AI billing smoke wallet', () => {
  it('touches only the smoke workspace', async () => {
    const { admin, writes } = fakeAdmin();
    await resetSmokeWallet(admin, TEST, SMOKE, 16);
    expect(writes).toEqual([
      'update credit_wallets ws-1',
      'delete credit_transactions ws-1',
    ]);
  });

  it.each<[string, Parameters<typeof fakeAdmin>, Row, string]>([
    [
      'a workspace that was renamed',
      [
        undefined,
        {
          accounts: [{ id: 'ws-1', name: 'Real', owner_user_id: 'login-1' }],
        },
      ],
      SMOKE,
      'test name',
    ],
    ['another account id', [], { ...SMOKE, accountId: 'real' }, 'changed'],
    [
      'a login that is not the test one',
      [[login({ phone: '' })]],
      SMOKE,
      'phone',
    ],
    ['a missing login', [[]], SMOKE, 'gone'],
    ['no login id', [], { accountId: 'ws-1' }, 'no login id'],
    [
      'a failed lookup',
      [undefined, {}, { table: 'profiles' }],
      SMOKE,
      'unavailable',
    ],
  ])('writes nothing for %s', async (_name, world, smoke, message) => {
    const { admin, writes } = fakeAdmin(...world);
    await expect(resetSmokeWallet(admin, TEST, smoke, 0)).rejects.toThrow(
      message
    );
    expect(writes).toEqual([]);
  });

  it('keeps the ledger when the wallet was not reset', async () => {
    const { admin, writes } = fakeAdmin(undefined, { credit_wallets: [] });
    await expect(resetSmokeWallet(admin, TEST, SMOKE, 0)).rejects.toThrow(
      'expected one wallet'
    );
    expect(writes.join()).not.toContain('credit_transactions');
  });
});
