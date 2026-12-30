import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertTestPhoneUnused,
  deleteTestLogin,
  findOwnTestWorkspace,
  findTestLogin,
} from '../../e2e/support/test-login.mjs';

type Row = Record<string, unknown>;

const TEST = {
  email: 'harness@example.test',
  phone: '+910000000001',
  name: 'Synthetic E2E',
  invitePrefix: 'e2e-',
};

const login = (over: Row = {}): Row => ({
  id: 'login-1',
  email: TEST.email,
  phone: '910000000001',
  user_metadata: { full_name: TEST.name, beta_invite: 'e2e-abc' },
  ...over,
});

const stranger = (n: number): Row => ({
  id: `other-${n}`,
  email: `other-${n}@example.test`,
  phone: '',
  user_metadata: {},
});

interface World {
  users?: Row[];
  tables?: Record<string, Row[]>;
  pageCap?: number;
  total?: number;
  failPage?: number;
  repeatPages?: boolean;
  failTable?: string;
  nullTable?: string;
  deleteReturns?: unknown;
  deleteError?: string;
  deleteLeavesWorkspace?: boolean;
  failLoginDelete?: boolean;
}

function fakeAdmin(world: World = {}) {
  const users = world.users ?? [login()];
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: 'ws-1',
        name: TEST.name,
        owner_user_id: 'login-1',
      },
    ],
    profiles: [{ id: 'p-1', user_id: 'login-1', account_id: 'ws-1' }],
    account_invitations: [],
    subscriptions: [],
    credit_transactions: [],
    den_users: [],
    buyer_users: [],
    whatsapp_config: [],
    ...world.tables,
  };
  const deleted: string[] = [];
  const pages: number[] = [];

  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    const run = () => {
      if (world.failTable === table) {
        return { data: null, error: { message: `${table} unavailable` } };
      }
      if (world.nullTable === table) return { data: null, error: null };
      const rows = tables[table].filter((row) => filters.every((f) => f(row)));
      return { data: rows, error: null };
    };
    const query = {
      select: () => query,
      limit: () => query,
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
        const re = new RegExp(`^${pattern.replace(/%/g, '.*')}$`, 'i');
        filters.push((row) => re.test(String(row[column] ?? '')));
        return query;
      },
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve),
    };
    return query;
  };

  const calls: [string, Row][] = [];
  const rpc = async (name: string, args: Row) => {
    calls.push([name, args]);
    if (world.deleteError) {
      return { data: null, error: { message: world.deleteError } };
    }
    if ('deleteReturns' in world) {
      return { data: world.deleteReturns, error: null };
    }
    const id = args.p_account_id;
    if (!world.deleteLeavesWorkspace) {
      deleted.push(`accounts:${id}`);
      tables.accounts = tables.accounts.filter((row) => row.id !== id);
      tables.profiles = tables.profiles.filter((row) => row.account_id !== id);
    }
    return { data: id, error: null };
  };

  const admin = {
    from,
    rpc,
    auth: {
      admin: {
        listUsers: async ({
          page,
          perPage,
        }: {
          page: number;
          perPage: number;
        }) => {
          pages.push(page);
          if (world.failPage === page) {
            return { data: { users: [] }, error: { message: 'list failed' } };
          }
          const size = Math.min(perPage, world.pageCap ?? perPage);
          const start = world.repeatPages ? 0 : (page - 1) * size;
          return {
            data: {
              users: users.slice(start, start + size),
              total: world.total ?? users.length,
            },
            error: null,
          };
        },
        getUserById: async (id: string) => {
          const user = users.find((u) => u.id === id);
          return user
            ? { data: { user }, error: null }
            : { data: { user: null }, error: { message: 'not found' } };
        },
        deleteUser: async (id: string) => {
          if (world.failLoginDelete) return { error: { message: 'refused' } };
          deleted.push(`login:${id}`);
          return { error: null };
        },
      },
    },
  };
  return { admin, calls, deleted, pages };
}

describe('finding the E2E test login', () => {
  it('finds a login beyond the first thousand', async () => {
    const users = [
      ...Array.from({ length: 2300 }, (_, n) => stranger(n)),
      login(),
    ];
    const { admin, pages } = fakeAdmin({ users });
    expect((await findTestLogin(admin, TEST))?.id).toBe('login-1');
    expect(pages).toEqual([1, 2, 3, 4]);
  });

  it('keeps reading when the server returns smaller pages than asked', async () => {
    const users = [
      ...Array.from({ length: 120 }, (_, n) => stranger(n)),
      login(),
    ];
    const { admin } = fakeAdmin({ users, pageCap: 50 });
    expect((await findTestLogin(admin, TEST))?.id).toBe('login-1');
  });

  it('finds a second match on a later page and refuses', async () => {
    const users = [
      login(),
      ...Array.from({ length: 1500 }, (_, n) => stranger(n)),
      login({ id: 'login-2', email: 'HARNESS@example.test', phone: '' }),
    ];
    const { admin } = fakeAdmin({ users });
    await expect(findTestLogin(admin, TEST)).rejects.toThrow('2 logins match');
  });

  it('returns nothing only after every page was read', async () => {
    const users = Array.from({ length: 1001 }, (_, n) => stranger(n));
    const { admin, pages } = fakeAdmin({ users });
    expect(await findTestLogin(admin, TEST)).toBeNull();
    expect(pages).toEqual([1, 2, 3]);
  });

  it.each([
    ['a failed first page', { failPage: 1 }, 'page 1'],
    ['a failed later page', { failPage: 2 }, 'page 2'],
    ['a short list', { total: 9 }, 'read 1 of 9'],
    ['a repeating page', { repeatPages: true }, 'repeats'],
  ])('refuses %s', async (_name, world, message) => {
    const { admin } = fakeAdmin(world);
    await expect(findTestLogin(admin, TEST)).rejects.toThrow(message);
  });

  it.each([
    ['another phone', { phone: '910000000009' }, 'test phone'],
    ['another email', { email: 'someone@example.test' }, 'test email'],
    [
      'another name',
      { user_metadata: { full_name: 'Someone', beta_invite: 'e2e-abc' } },
      'test name',
    ],
    [
      'an ordinary invite',
      { user_metadata: { full_name: TEST.name, beta_invite: 'CONVO-1' } },
      'test invite',
    ],
    ['no metadata', { user_metadata: undefined }, 'test name'],
  ])('refuses a login with %s', async (_name, over, message) => {
    const { admin } = fakeAdmin({ users: [login(over)] });
    await expect(findTestLogin(admin, TEST)).rejects.toThrow(message);
  });
});

describe('deleting the E2E test login', () => {
  it('deletes the workspace, then the login', async () => {
    const { admin, calls, deleted } = fakeAdmin();
    await deleteTestLogin(admin, 'login-1', TEST);
    expect(calls).toEqual([
      [
        'delete_e2e_test_workspace',
        { p_account_id: 'ws-1', p_user_id: 'login-1' },
      ],
    ]);
    expect(deleted).toEqual(['accounts:ws-1', 'login:login-1']);
  });

  it('finishes a cleanup that stopped after the workspace', async () => {
    const { admin, deleted } = fakeAdmin({
      tables: { accounts: [], profiles: [] },
    });
    await deleteTestLogin(admin, 'login-1', TEST);
    expect(deleted).toEqual(['login:login-1']);
  });

  const account = (over: Row = {}) => ({
    id: 'ws-1',
    name: TEST.name,
    owner_user_id: 'login-1',
    ...over,
  });
  const profile = (over: Row = {}) => ({
    id: 'p-1',
    user_id: 'login-1',
    account_id: 'ws-1',
    ...over,
  });

  it.each<[string, World, string]>([
    [
      'a workspace with another name',
      { tables: { accounts: [account({ name: 'Real Agency' })] } },
      'test name',
    ],
    [
      'two owned workspaces',
      { tables: { accounts: [account(), account({ id: 'ws-2' })] } },
      'owns 2 workspaces',
    ],
    [
      'a workspace with another member',
      {
        tables: { profiles: [profile(), profile({ id: 'p-2', user_id: 'x' })] },
      },
      'other members',
    ],
    [
      'membership of a workspace it does not own',
      {
        tables: {
          accounts: [account({ id: 'real', owner_user_id: 'x' })],
          profiles: [profile({ account_id: 'real' })],
        },
      },
      'does not own',
    ],
    [
      'an owner whose profile is in another workspace',
      { tables: { profiles: [profile({ account_id: 'real' })] } },
      'not a member of only',
    ],
    [
      'a connected WhatsApp number',
      { tables: { whatsapp_config: [{ id: 'wa', account_id: 'ws-1' }] } },
      'WhatsApp number',
    ],
    [
      'an owner portal user',
      { tables: { den_users: [{ id: 'd', auth_user_id: 'login-1' }] } },
      'den_users',
    ],
    [
      'a buyer portal user',
      { tables: { buyer_users: [{ id: 'b', auth_user_id: 'login-1' }] } },
      'buyer_users',
    ],
    [
      'a login that is not the test one',
      { users: [login({ email: 'someone@example.test' })] },
      'test email',
    ],
    [
      'an open team invitation',
      { tables: { account_invitations: [{ id: 'i', account_id: 'ws-1' }] } },
      'open team invitation',
    ],
    [
      'a paid subscription',
      {
        tables: {
          subscriptions: [
            { account_id: 'ws-1', razorpay_subscription_id: 'sub_x' },
          ],
        },
      },
      'real billing',
    ],
    [
      'a credit payment',
      {
        tables: {
          credit_transactions: [
            { id: 'c', account_id: 'ws-1', gateway_payment_id: 'pay_x' },
          ],
        },
      },
      'real billing',
    ],
    ['a missing login', { users: [] }, 'not found'],
    [
      'a refusal by the database',
      { deleteError: 'The workspace has a WhatsApp number connected' },
      'so its login stays: The workspace has a WhatsApp number connected',
    ],
    [
      'a database without the function',
      { deleteError: 'Could not find the function' },
      'Could not find the function',
    ],
    ['an empty delete reply', { deleteReturns: null }, 'was not deleted'],
    [
      'a delete reply for another workspace',
      { deleteReturns: 'real' },
      'was not deleted',
    ],
    [
      'a workspace still there after the delete',
      { deleteLeavesWorkspace: true },
      'still owns a workspace',
    ],
    ...[
      'accounts',
      'profiles',
      'den_users',
      'buyer_users',
      'whatsapp_config',
      'account_invitations',
      'subscriptions',
      'credit_transactions',
    ].flatMap((table): [string, World, string][] => [
      [`a failed ${table} read`, { failTable: table }, 'unavailable'],
      [`an empty ${table} reply`, { nullTable: table }, 'without rows'],
    ]),
  ])('deletes nothing for %s', async (_name, world, message) => {
    const { admin, deleted } = fakeAdmin(world);
    await expect(deleteTestLogin(admin, 'login-1', TEST)).rejects.toThrow(
      message
    );
    expect(deleted).toEqual([]);
  });

  it('reports a refused login delete', async () => {
    const { admin } = fakeAdmin({ failLoginDelete: true });
    await expect(deleteTestLogin(admin, 'login-1', TEST)).rejects.toThrow(
      'refused'
    );
  });

  it.each([
    { ...TEST, email: '' },
    { ...TEST, phone: '' },
    { ...TEST, name: ' ' },
    { ...TEST, invitePrefix: '' },
  ])('refuses an incomplete expected identity', async (expected) => {
    const { admin, deleted } = fakeAdmin();
    await expect(deleteTestLogin(admin, 'login-1', expected)).rejects.toThrow(
      'incomplete'
    );
    await expect(findTestLogin(admin, expected)).rejects.toThrow('incomplete');
    expect(deleted).toEqual([]);
  });
});

describe('creating an E2E test login', () => {
  it.each(['+910000000001', '0000000001', '+91 00000 00001', '91-0000000001'])(
    'refuses a phone a profile already has, written as %s',
    async (phone) => {
      const { admin } = fakeAdmin({
        tables: { profiles: [{ id: 'p', phone }] },
      });
      await expect(assertTestPhoneUnused(admin, TEST.phone)).rejects.toThrow(
        'existing profile'
      );
    }
  );

  it('accepts an unused phone and refuses a failed lookup', async () => {
    await expect(
      assertTestPhoneUnused(fakeAdmin().admin, TEST.phone)
    ).resolves.toBeUndefined();
    await expect(
      assertTestPhoneUnused(
        fakeAdmin({ failTable: 'profiles' }).admin,
        TEST.phone
      )
    ).rejects.toThrow('unavailable');
  });

  it('does not accept a workspace the login only joined', async () => {
    const { admin } = fakeAdmin({
      tables: {
        accounts: [{ id: 'real', name: 'Real', owner_user_id: 'x' }],
        profiles: [{ id: 'p', user_id: 'login-1', account_id: 'real' }],
      },
    });
    await expect(findOwnTestWorkspace(admin, 'login-1', TEST)).rejects.toThrow(
      'does not own'
    );
  });
});

describe('the E2E scripts', () => {
  const read = (name: string) =>
    readFileSync(join(process.cwd(), 'e2e', name), 'utf8');

  it.each(['provision.ts', 'agent-inventory-sharing.mjs'])(
    '%s deletes logins and workspaces only through the helper',
    (name) => {
      const source = read(name);
      expect(source).toContain('await deleteTestLogin(admin, ');
      expect(source).not.toContain('admin.deleteUser(');
      expect(source).not.toMatch(/from\('accounts'\)\s*\.delete\(/);
      expect(source.indexOf('await assertTestPhoneUnused(')).toBeLessThan(
        source.indexOf('admin.createUser(')
      );
    }
  );

  it('never delete a workspace outside the database function', () => {
    const helper = read('support/test-login.mjs');
    expect(helper).not.toContain('.delete(');
    expect(helper.match(/'delete_e2e_test_workspace'/g)).toHaveLength(1);
  });

  it('write and clean fixtures only in a verified workspace', () => {
    const provision = read('provision.ts');
    expect(provision.indexOf('await findOwnTestWorkspace(')).toBeLessThan(
      provision.indexOf('await seedContactFollowupFixtures(')
    );
    const inventory = read('agent-inventory-sharing.mjs');
    expect(inventory).toContain('accountId: workspace.id');
    expect(inventory).not.toMatch(
      /from\('(properties|contacts)'\)\s*\.delete\(/
    );
  });
});
