import { describe, expect, it } from 'vitest';
import {
  prepareSmokeAccount,
  resetSmokeWallet,
  smokeIdentity,
  smokeLedgerSince,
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
  faults: {
    table?: string;
    page?: number;
    joins?: string;
    beforeWrite?: (table: string, tables: Record<string, Row[]>) => void;
  } = {}
) {
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: 'ws-1',
        name: TEST.name,
        owner_user_id: 'login-1',
        updated_at: 'v1',
      },
    ],
    account_invitations: [],
    subscriptions: [{ account_id: 'ws-1' }],
    profiles: [{ id: 'p-1', user_id: 'login-1', account_id: 'ws-1' }],
    den_users: [],
    buyer_users: [],
    whatsapp_config: [],
    credit_wallets: [
      { id: 'w-1', account_id: 'ws-1', updated_at: 'v1' },
      { id: 'w-2', account_id: 'real', updated_at: 'v1' },
    ],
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
    let inserted: Row = {};
    const run = () => {
      if (faults.table === table) {
        return { data: null, error: { message: `${table} unavailable` } };
      }
      if (verb) faults.beforeWrite?.(table, tables);
      const rows = (tables[table] ?? []).filter((row) =>
        filters.every((f) => f(row))
      );
      if (verb === 'insert' || (verb && rows.length > 0)) {
        writes.push(
          `${verb} ${table} ${verb === 'insert' ? (inserted.account_id ?? '') : rows.map((r) => r.account_id).join()}`.trim()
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
      insert: (row: Row) => {
        inserted = row;
        return write('insert')();
      },
      order: () => query,
      or: () => {
        filters.push((row) =>
          Boolean(row.gateway_order_id || row.gateway_payment_id)
        );
        return query;
      },
      is: (column: string, value: unknown) => {
        filters.push((row) => (row[column] ?? null) === value);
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
              updated_at: 'v1',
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
    expect(writes).toEqual(['password login-1', 'update subscriptions ws-1']);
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
      'insert subscriptions ws-new',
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

  it('does not overwrite a subscription that became real', async () => {
    const { admin, tables } = fakeAdmin(undefined, undefined, {
      beforeWrite: (table, all) => {
        if (table === 'subscriptions')
          all[table][0].razorpay_subscription_id = 'sub_x';
      },
    });
    const from = admin.from;
    const updated: string[] = [];
    admin.from = (table: string) => {
      const query = from(table);
      const insert = query.insert;
      query.insert = (row: Row) => {
        if (table !== 'subscriptions') return insert(row);
        updated.push('insert refused');
        return Promise.resolve({
          error: { message: 'duplicate key' },
        }) as never;
      };
      return query;
    };
    await expect(prepareSmokeAccount(admin, TEST)).rejects.toThrow(
      'duplicate key'
    );
    expect(updated).toEqual(['insert refused']);
    expect(tables.subscriptions).toEqual([
      { account_id: 'ws-1', razorpay_subscription_id: 'sub_x' },
    ]);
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
          accounts: [
            {
              id: 'ws-1',
              name: 'Real',
              owner_user_id: 'login-1',
              updated_at: 'v1',
            },
          ],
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
    expect(writes).toEqual(['update credit_wallets ws-1']);
  });

  it.each<[string, Parameters<typeof fakeAdmin>, Row, string]>([
    [
      'a workspace that was renamed',
      [
        undefined,
        {
          accounts: [
            {
              id: 'ws-1',
              name: 'Real',
              owner_user_id: 'login-1',
              updated_at: 'v1',
            },
          ],
        },
      ],
      SMOKE,
      'test name',
    ],
    ['another account id', [], { ...SMOKE, accountId: 'real' }, 'changed'],
    [
      'a workspace that paid for credits',
      [
        undefined,
        {
          credit_transactions: [
            { id: 'c', account_id: 'ws-1', gateway_order_id: 'order_x' },
          ],
        },
      ],
      SMOKE,
      'real billing',
    ],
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

  it('counts only ledger rows added after the reset', async () => {
    const { admin, tables, writes } = fakeAdmin();
    const before = await resetSmokeWallet(admin, TEST, SMOKE, 16);
    expect(await smokeLedgerSince(admin, 'ws-1', before)).toEqual([]);
    tables.credit_transactions.push({ id: 'c-3', account_id: 'ws-1' });
    const rows = await smokeLedgerSince(admin, 'ws-1', before);
    expect(rows.map((row: Row) => row.id)).toEqual(['c-3']);
    expect(writes.join()).not.toContain('delete');
  });

  it('writes nothing when the wallet changed after it was read', async () => {
    const { admin, writes } = fakeAdmin(undefined, undefined, {
      beforeWrite: (table, tables) => {
        if (table === 'credit_wallets') tables[table][0].updated_at = 'v2';
      },
    });
    await expect(resetSmokeWallet(admin, TEST, SMOKE, 0)).rejects.toThrow(
      'changed while it was being checked'
    );
    expect(writes).toEqual([]);
  });

  it('stops when there is no wallet', async () => {
    const { admin, writes } = fakeAdmin(undefined, { credit_wallets: [] });
    await expect(resetSmokeWallet(admin, TEST, SMOKE, 0)).rejects.toThrow(
      'expected one wallet'
    );
    expect(writes).toEqual([]);
  });
});
