import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  functionIn,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const REFUNDS = '20261228121500_payment_refunds.sql';
const PAYMENTS = '20261230182500_billing_payments.sql';
const CREDITS = '20261230182600_refunded_credits_gateway.sql';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE subscriptions (
  account_id uuid PRIMARY KEY, plan text, current_period_end timestamptz
);
CREATE TABLE subscription_events (
  account_id uuid, event_type text, to_plan text, razorpay_event_id text,
  metadata jsonb, created_at timestamptz
);
CREATE TABLE razorpay_orders (order_id text UNIQUE, status text);
CREATE TABLE credit_wallets (
  account_id uuid PRIMARY KEY, monthly_credits int, bonus_credits int,
  purchased_credits int, total_credits int, monthly_reset_at timestamptz
);
CREATE TABLE credit_transactions (
  account_id uuid, type text, bucket text, amount int, balance_after int,
  description text, payment_gateway text, gateway_payment_id text,
  created_at timestamptz DEFAULT NOW()
);
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
${latestFunction('update_updated_at_column')}
`;

const refund = (id: string) => `
INSERT INTO payment_refunds (razorpay_refund_id, razorpay_payment_id, kind,
  status, status_at, amount, refunded_at)
VALUES (${quote(id)}, 'pay_1', 'unmatched', 'processed', NOW(), 100, NOW());`;

type Facts = { amount?: number; invoice?: string };

/** The statement PostgREST makes of savePayment()'s upsert. */
function save(paymentId: string, facts: Facts = {}, gateway = 'razorpay') {
  const columns = [
    ['account_id', key('Acme')],
    ['kind', quote('subscription')],
    ['gateway', quote(gateway)],
    ['payment_id', quote(paymentId)],
    ...(facts.amount ? [['amount', String(facts.amount)]] : []),
    ...(facts.invoice ? [['invoice_id', quote(facts.invoice)]] : []),
  ];
  const names = columns.map(([name]) => name);
  return `SET ROLE service_role;
INSERT INTO billing_payments (${names.join(', ')})
VALUES (${columns.map(([, value]) => value).join(', ')})
ON CONFLICT (gateway, payment_id) DO UPDATE
SET ${names.map((name) => `${name} = EXCLUDED.${name}`).join(', ')};
RESET ROLE;`;
}

describe('[BIL-012] the payments migration', () => {
  it('changes one value in the function it replaces', () => {
    const before = functionIn(REFUNDS, 'remove_refunded_credits');
    expect(functionIn(CREDITS, 'remove_refunded_credits')).toBe(
      before?.replace(
        "'razorpay', r.razorpay_payment_id",
        'r.gateway, r.razorpay_payment_id'
      )
    );
  });

  it.each([PAYMENTS, CREDITS])(
    '%s has no statement the Supabase connector holds back',
    (file) => {
      expect(readMigration(file)).not.toMatch(/\bDROP\b/i);
    }
  );

  it('only adds to production before the app needs it', () => {
    const statements = readMigration(PAYMENTS).replace(/--.*$/gm, '');
    expect(statements).not.toMatch(/OR REPLACE FUNCTION|\bUPDATE public\./i);
  });
});

describe.skipIf(!canRunPostgres)('[BIL-012] payments, in SQL', () => {
  const { start, stop, sql } = scratchPostgres('billing-payments');

  beforeAll(() => {
    start();
    sql('postgres', SCHEMA);
    sql('postgres', readMigration(REFUNDS));
    sql('postgres', refund('rfnd_before'));
    for (const file of [PAYMENTS, CREDITS, PAYMENTS, CREDITS]) {
      sql('postgres', readMigration(file));
    }
    sql(
      'postgres',
      `INSERT INTO accounts VALUES (${key('Acme')}, 'Acme'), (${key('Beta')}, 'Beta');`
    );
  }, 60_000);

  afterAll(stop);

  it('keeps one row per payment, filling gaps and clearing nothing', () => {
    sql('postgres', save('pay_1'));
    sql('postgres', save('pay_1', { amount: 79900, invoice: 'inv_1' }));
    sql('postgres', save('pay_1'));
    sql('postgres', save('pay_1', { amount: 1900 }, 'stripe'));
    expect(
      sql(
        'postgres',
        `SELECT gateway, amount, invoice_id, currency IS NULL
         FROM billing_payments WHERE payment_id = 'pay_1' ORDER BY gateway;`
      )
    ).toBe('razorpay|79900|inv_1|t\nstripe|1900||t');
  });

  it('is out of reach of signed-in people and visitors', () => {
    for (const role of ['anon', 'authenticated']) {
      for (const query of [
        'SELECT 1 FROM billing_payments',
        'UPDATE billing_payments SET amount = 1',
        'DELETE FROM billing_payments',
      ]) {
        expect(() => sql('postgres', `SET ROLE ${role}; ${query};`)).toThrow(
          /permission denied/
        );
      }
      expect(
        sql(
          'postgres',
          `SELECT has_function_privilege('${role}',
             'remove_refunded_credits(uuid, uuid)', 'EXECUTE');`
        )
      ).toBe('f');
    }
    expect(
      sql(
        'postgres',
        `SELECT relrowsecurity FROM pg_class WHERE relname = 'billing_payments';`
      )
    ).toBe('t');
  });

  it('refuses a gateway or kind it does not know', () => {
    expect(() => sql('postgres', save('pay_2', {}, 'paypal'))).toThrow(
      /violates check constraint/
    );
    expect(() =>
      sql(
        'postgres',
        `INSERT INTO billing_payments (account_id, kind, gateway, payment_id)
         VALUES (${key('Acme')}, 'unmatched', 'stripe', 'pi_9');`
      )
    ).toThrow(/violates check constraint/);
  });

  it('counts refunds recorded before it as Razorpay ones', () => {
    sql('postgres', refund('rfnd_after'));
    expect(
      sql('postgres', 'SELECT DISTINCT gateway FROM payment_refunds;')
    ).toBe('razorpay');
  });

  it("goes with its workspace, and leaves another workspace's", () => {
    sql('postgres', save('pay_3'));
    sql(
      'postgres',
      `INSERT INTO billing_payments (account_id, kind, gateway, payment_id)
       VALUES (${key('Beta')}, 'marketplace', 'razorpay', 'pay_beta');
       DELETE FROM accounts WHERE id = ${key('Acme')};`
    );
    expect(sql('postgres', 'SELECT payment_id FROM billing_payments;')).toBe(
      'pay_beta'
    );
  });
});
