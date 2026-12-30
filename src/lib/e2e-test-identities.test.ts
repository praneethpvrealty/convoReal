import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AUTH_SCHEMA,
  canRunPostgres,
  latestFunction,
  migrations,
  quote,
  scratchPostgres,
} from '@/lib/migrations/scratch-postgres';
import {
  HARNESS_LOGIN,
  inventoryLogin,
} from '../../e2e/support/test-identities.mjs';

const now = Date.now();
const stamp = `${now}-${randomBytes(4).toString('hex')}`;
const LOGINS = [
  HARNESS_LOGIN,
  inventoryLogin('A', stamp, now),
  inventoryLogin('B', stamp, now),
];

const added = migrations.some((name) =>
  name.endsWith('_delete_e2e_test_workspace.sql')
);

describe('E2E test identities', () => {
  it('are distinct', () => {
    for (const key of ['email', 'phone', 'name', 'invitePrefix'] as const) {
      expect(new Set(LOGINS.map((login) => login[key])).size).toBe(3);
    }
  });
});

describe.skipIf(!added || !canRunPostgres)(
  'delete_e2e_test_workspace and the E2E scripts',
  () => {
    const db = scratchPostgres('e2e-identities');
    const run = (sql: string) => db.sql('postgres', sql);
    const ACCOUNT = '00000000-0000-4000-8000-000000000001';
    const USER = '00000000-0000-4000-8000-000000000002';

    beforeAll(() => {
      db.start();
      run(`${AUTH_SCHEMA}
        CREATE TABLE auth.users (id uuid, email text, phone text, raw_user_meta_data jsonb);
        CREATE TABLE beta_invites (id uuid, code text);
        CREATE TABLE accounts (id uuid, name text, owner_user_id uuid, beta_invite_id uuid);
        CREATE TABLE profiles (user_id uuid, account_id uuid);
        CREATE TABLE account_invitations (account_id uuid, accepted_at timestamptz);
        CREATE TABLE whatsapp_config (account_id uuid);
        CREATE TABLE subscriptions (
          account_id uuid, razorpay_subscription_id text, razorpay_customer_id text,
          canceled_at timestamptz, current_period_start timestamptz, current_period_end timestamptz
        );
        CREATE TABLE subscription_events (account_id uuid, event_type text, razorpay_event_id text);
        CREATE TABLE credit_transactions (account_id uuid, gateway_order_id text, gateway_payment_id text);
        CREATE TABLE den_users (auth_user_id uuid);
        CREATE TABLE buyer_users (auth_user_id uuid);
        ${latestFunction('workspace_razorpay_subscriptions')}
        ${latestFunction('delete_e2e_test_workspace')}`);
    }, 60_000);
    afterAll(() => db.stop());

    it.each(LOGINS)('agree on $name', (login) => {
      const meta = JSON.stringify({
        full_name: login.name,
        beta_invite: `${login.invitePrefix}abc`,
      });
      run(`TRUNCATE auth.users, accounts, profiles;
        INSERT INTO auth.users VALUES
          ('${USER}', ${quote(login.email)}, ${quote(login.phone.slice(1))}, ${quote(meta)});
        INSERT INTO accounts VALUES ('${ACCOUNT}', ${quote(login.name)}, '${USER}', NULL);
        INSERT INTO profiles VALUES ('${USER}', '${ACCOUNT}');`);
      expect(
        run(`SELECT delete_e2e_test_workspace('${ACCOUNT}', '${USER}')`)
      ).toBe(ACCOUNT);
      expect(run('SELECT count(*) FROM accounts')).toBe('0');
    });
  }
);
