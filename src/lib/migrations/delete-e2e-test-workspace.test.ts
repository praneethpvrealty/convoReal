import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTH_SCHEMA,
  canRunPostgres,
  latestFunction,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const MIGRATION = '20261230184518_delete_e2e_test_workspace.sql';
const sql = readMigration(MIGRATION);

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WORKSPACE = uuid(1);
const REAL = uuid(2);
const LOGIN = uuid(11);
const STRANGER = uuid(12);
const INVITE = uuid(21);

const CHILDREN = [
  'profiles',
  'account_invitations',
  'whatsapp_config',
  'subscriptions',
  'subscription_events',
  'credit_transactions',
];

const SCHEMA = `
${AUTH_SCHEMA}
CREATE ROLE service_role;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY, email text, phone text, raw_user_meta_data jsonb
);
CREATE TABLE beta_invites (id uuid PRIMARY KEY, code text);
CREATE TABLE accounts (
  id uuid PRIMARY KEY, name text, owner_user_id uuid,
  beta_invite_id uuid REFERENCES beta_invites ON DELETE SET NULL
);
CREATE TABLE profiles (user_id uuid PRIMARY KEY, account_id uuid NOT NULL);
CREATE TABLE account_invitations (account_id uuid, accepted_at timestamptz);
CREATE TABLE whatsapp_config (account_id uuid);
CREATE TABLE subscriptions (
  account_id uuid UNIQUE, razorpay_subscription_id text, razorpay_customer_id text,
  canceled_at timestamptz, current_period_start timestamptz, current_period_end timestamptz
);
CREATE TABLE subscription_events (account_id uuid, event_type text, razorpay_event_id text);
CREATE TABLE credit_transactions (
  account_id uuid, gateway_order_id text, gateway_payment_id text
);
CREATE TABLE contacts (account_id uuid REFERENCES accounts ON DELETE CASCADE);
CREATE TABLE den_users (auth_user_id uuid);
CREATE TABLE buyer_users (auth_user_id uuid);
GRANT USAGE ON SCHEMA public TO service_role;
`;

const KEYS = CHILDREN.map(
  (table) =>
    `ALTER TABLE ${table} ADD FOREIGN KEY (account_id) REFERENCES accounts ON DELETE CASCADE;`
).join('\n');

const HARNESS = {
  email: 'claude-e2e-harness@convoreal.com',
  phone: '919000000001',
  name: 'Claude E2E',
  invite: 'e2e-abc',
};
const INVENTORY = {
  email: 'inventory-a-1767100000000-0a1b2c3d@convoreal-test.invalid',
  phone: '919910123456',
  name: 'Inventory Agent A',
  invite: 'e2e-inventory-a-abc',
};
type Identity = typeof HARNESS;

const seed = (login: Identity, workspaceName = login.name) => `
TRUNCATE auth.users, beta_invites, accounts, contacts, den_users, buyer_users,
  ${CHILDREN.join(', ')} CASCADE;
INSERT INTO auth.users VALUES
  ('${LOGIN}', '${login.email}', '${login.phone}',
   '{"full_name":"${login.name}","beta_invite":"${login.invite}"}'),
  ('${STRANGER}', 'someone@example.test', '910000000002', '{}');
INSERT INTO beta_invites VALUES ('${INVITE}', '${login.invite}');
INSERT INTO accounts VALUES
  ('${WORKSPACE}', '${workspaceName}', '${LOGIN}', '${INVITE}'),
  ('${REAL}', 'Real Agency', '${STRANGER}', NULL);
INSERT INTO profiles VALUES
  ('${LOGIN}', '${WORKSPACE}'), ('${STRANGER}', '${REAL}');
INSERT INTO subscriptions (account_id) VALUES ('${WORKSPACE}');
INSERT INTO contacts VALUES ('${WORKSPACE}'), ('${REAL}');
`;

const call = (account = `'${WORKSPACE}'`, user = `'${LOGIN}'`) =>
  `SELECT delete_e2e_test_workspace(${account}, ${user})`;

describe('delete_e2e_test_workspace, as written', () => {
  it('is for the service role only', () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.delete_e2e_test_workspace\(UUID, UUID\)\s+FROM PUBLIC, anon, authenticated;/
    );
    expect(sql.match(/GRANT [^;]+;/g)).toEqual([
      expect.stringMatching(/TO service_role;$/),
    ]);
  });

  it('can be applied by the Supabase connector', () => {
    expect(sql).not.toMatch(/\bdrop\b/i);
  });

  it('locks before it checks', () => {
    const account = sql.indexOf('FROM public.accounts a');
    const locked = sql.indexOf('FOR UPDATE;', account);
    expect(locked).toBeGreaterThan(account);
    for (const table of CHILDREN) {
      if (table === 'subscription_events') continue;
      expect(sql.indexOf(`FROM public.${table} `)).toBeGreaterThan(locked);
    }
  });
});

describe.skipIf(!canRunPostgres)('delete_e2e_test_workspace', () => {
  const db = scratchPostgres('delete-e2e');
  const run = (statement: string) => db.sql('postgres', statement);
  const accounts = () => run('SELECT name FROM accounts ORDER BY name');
  const refusal = (statement: string) => {
    try {
      run(statement);
      return 'allowed';
    } catch (error) {
      return String(error).match(/ERROR:\s+(.*)/)?.[1] ?? String(error);
    }
  };

  beforeAll(() => {
    db.start();
    run(SCHEMA);
    run('CREATE DATABASE unkeyed TEMPLATE postgres');
    run(
      [KEYS, latestFunction('workspace_razorpay_subscriptions'), sql, sql].join(
        '\n'
      )
    );
  }, 60_000);
  afterAll(() => db.stop());
  beforeEach(() => void run(seed(HARNESS)));

  it.each([
    ['the harness', HARNESS],
    ['an inventory agent', INVENTORY],
  ])('deletes only the workspace of %s', (_name, login) => {
    run(seed(login));
    expect(run(call())).toBe(WORKSPACE);
    expect(accounts()).toBe('Real Agency');
    expect(run('SELECT account_id FROM contacts')).toBe(REAL);
    expect(run('SELECT count(*) FROM auth.users')).toBe('2');
  });

  it('accepts a workspace whose invite was already removed', () => {
    run('DELETE FROM beta_invites');
    expect(run(call())).toBe(WORKSPACE);
  });

  it('runs for the service role and nobody else', () => {
    for (const role of ['anon', 'authenticated']) {
      expect(refusal(`SET ROLE ${role}; ${call()}`)).toMatch(
        /permission denied for function/
      );
    }
    expect(run(`SET ROLE service_role; ${call()}`)).toBe(WORKSPACE);
  });

  const setLogin = (values: string) =>
    `UPDATE auth.users SET ${values} WHERE id = '${LOGIN}'`;
  const NOT_TEST = 'The login is not an E2E test login';

  it.each([
    ['another email', setLogin(`email = 'someone@convoreal.com'`), NOT_TEST],
    ['no email', setLogin('email = NULL'), NOT_TEST],
    ['another phone', setLogin(`phone = '919000000002'`), NOT_TEST],
    ['no phone', setLogin('phone = NULL'), NOT_TEST],
    ['no metadata', setLogin('raw_user_meta_data = NULL'), NOT_TEST],
    [
      'an ordinary invite',
      setLogin(
        `raw_user_meta_data = '{"full_name":"Claude E2E","beta_invite":"CONVO-1"}'`
      ),
      NOT_TEST,
    ],
    [
      'another workspace name',
      `UPDATE accounts SET name = 'Agency' WHERE id = '${WORKSPACE}'`,
      'The workspace does not have the test name',
    ],
    [
      'another owner',
      `UPDATE accounts SET owner_user_id = '${STRANGER}' WHERE id = '${WORKSPACE}'`,
      'The login does not own the workspace',
    ],
    [
      'an ordinary invite on the workspace',
      `UPDATE beta_invites SET code = 'CONVO-1'`,
      'The workspace was not created with a test invite',
    ],
    [
      'a second owned workspace',
      `INSERT INTO accounts VALUES ('${uuid(3)}', 'Claude E2E', '${LOGIN}')`,
      'The login owns another workspace',
    ],
    [
      'another member',
      `UPDATE profiles SET account_id = '${WORKSPACE}'`,
      'The login is not the only member of only this workspace',
    ],
    [
      'membership elsewhere',
      `UPDATE profiles SET account_id = '${REAL}'`,
      'The login is not the only member of only this workspace',
    ],
    [
      'an owner portal login',
      `INSERT INTO den_users VALUES ('${LOGIN}')`,
      'The login is also a portal user',
    ],
    [
      'a buyer portal login',
      `INSERT INTO buyer_users VALUES ('${LOGIN}')`,
      'The login is also a portal user',
    ],
    [
      'an open invitation',
      `INSERT INTO account_invitations VALUES ('${WORKSPACE}', NULL)`,
      'The workspace has an open team invitation',
    ],
    [
      'a WhatsApp number',
      `INSERT INTO whatsapp_config VALUES ('${WORKSPACE}')`,
      'The workspace has a WhatsApp number connected',
    ],
    [
      'a paid plan',
      `UPDATE subscriptions SET razorpay_subscription_id = 'sub_x'`,
      'The workspace has real billing',
    ],
    [
      'an opened checkout',
      `INSERT INTO subscription_events VALUES ('${WORKSPACE}', 'subscription_created', 'sub_x')`,
      'The workspace has real billing',
    ],
    [
      'a credit payment',
      `INSERT INTO credit_transactions VALUES ('${WORKSPACE}', NULL, 'pay_x')`,
      'The workspace has real billing',
    ],
  ])('refuses %s', (_name, change, message) => {
    run(change);
    const before = accounts();
    expect(refusal(call())).toBe(message);
    expect(accounts()).toBe(before);
  });

  it('refuses wrong, missing and mismatched ids', () => {
    expect(refusal(call('NULL'))).toMatch(/are required/);
    expect(refusal(call(undefined, 'NULL'))).toMatch(/are required/);
    expect(refusal(call(`'${uuid(9)}'`))).toBe('The workspace does not exist');
    expect(refusal(call(undefined, `'${uuid(9)}'`))).toBe(
      'The login does not exist'
    );
    expect(refusal(call(`'${REAL}'`))).toBe(
      'The login does not own the workspace'
    );
    expect(refusal(call(`'${REAL}'`, `'${STRANGER}'`))).toBe(NOT_TEST);
  });

  it('refuses a stricter isolation level', () => {
    expect(
      refusal(`BEGIN ISOLATION LEVEL REPEATABLE READ; ${call()}; COMMIT`)
    ).toBe('Read committed isolation is required');
  });

  const held = async (statement: string) => {
    const session = db.session(
      'postgres',
      `BEGIN; ${statement}; SELECT pg_advisory_lock(7);
       SELECT pg_sleep(0.6); COMMIT;`
    );
    session.catch(() => undefined);
    const waiting = `SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted`;
    for (let tries = 0; run(waiting) === '0'; tries += 1) {
      if (tries > 200) throw new Error('The other session did not start');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return session;
  };

  const ARRIVALS: [string, string, string][] = [
    [
      'a member joining',
      `UPDATE profiles SET account_id = '${WORKSPACE}' WHERE user_id = '${STRANGER}'`,
      'The login is not the only member of only this workspace',
    ],
    [
      'an invitation',
      `INSERT INTO account_invitations VALUES ('${WORKSPACE}', NULL)`,
      'The workspace has an open team invitation',
    ],
    [
      'a WhatsApp connection',
      `INSERT INTO whatsapp_config VALUES ('${WORKSPACE}')`,
      'The workspace has a WhatsApp number connected',
    ],
    [
      'a checkout being opened',
      `INSERT INTO subscription_events VALUES ('${WORKSPACE}', 'subscription_created', 'sub_x')`,
      'The workspace has real billing',
    ],
    [
      'a credit payment',
      `INSERT INTO credit_transactions VALUES ('${WORKSPACE}', 'order_x', NULL)`,
      'The workspace has real billing',
    ],
  ];

  it.each([
    ...ARRIVALS,
    [
      'a plan being paid',
      `UPDATE subscriptions SET razorpay_customer_id = 'cust_x'`,
      'The workspace has real billing',
    ],
  ])('waits for %s in progress, then refuses', async (_name, change, why) => {
    const other = await held(change);
    expect(refusal(call())).toBe(why);
    await other;
    expect(accounts()).toBe('Claude E2E\nReal Agency');
  });

  it.each(ARRIVALS)('makes %s fail once it has started', async (_n, change) => {
    const deleting = await held(call());
    expect(refusal(change)).toMatch(/violates foreign key constraint/);
    await deleting;
    expect(accounts()).toBe('Real Agency');
    expect(run(`SELECT account_id FROM profiles`)).toBe(REAL);
  });

  it('gives up rather than wait for long', async () => {
    const other = db.session(
      'postgres',
      `BEGIN; SELECT 1 FROM accounts WHERE id = '${WORKSPACE}' FOR UPDATE;
       SELECT pg_advisory_lock(7); SELECT pg_sleep(6); COMMIT;`
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(refusal(call())).toMatch(/lock timeout/);
    await other;
    expect(accounts()).toBe('Claude E2E\nReal Agency');
  }, 15_000);

  it('is not created where locking the account would not hold a table', () => {
    const create = (statement: string) => {
      try {
        db.sql('unkeyed', statement);
        return 'created';
      } catch (error) {
        return String(error);
      }
    };
    expect(create(sql)).toContain('profiles.account_id has no foreign key');
    expect(
      db.sql(
        'unkeyed',
        `SELECT count(*) FROM pg_proc WHERE proname = 'delete_e2e_test_workspace'`
      )
    ).toBe('0');
  });
});
