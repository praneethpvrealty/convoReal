import { readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAYMENT_REPORTS, saveBillingPayment } from '@/test/billing-payments';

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

type Report = Record<string, unknown>;

const literal = (name: string, value: unknown) =>
  name === 'p_account_id'
    ? key(String(value))
    : typeof value === 'number'
      ? String(value)
      : quote(String(value));

/** A call of the function, as PostgREST makes it for the app. */
const save = (report: Report) => `SET ROLE service_role;
SELECT array_to_string(save_billing_payment(${Object.entries(report)
  .map(([name, value]) => `${name} => ${literal(name, value)}`)
  .join(', ')}), ',');`;

const plan = (paymentId: string, facts: Report = {}): Report => ({
  p_account_id: 'Acme',
  p_kind: 'subscription',
  p_gateway: 'razorpay',
  p_payment_id: paymentId,
  ...facts,
});

const inMemory = ({ p_account_id, ...facts }: Report) => ({
  account_id: p_account_id,
  ...Object.fromEntries(
    Object.entries(facts).map(([name, value]) => [name.slice(2), value])
  ),
});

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
    expect(statements).not.toMatch(/\bUPDATE public\./i);
    const functions = [
      ...statements.matchAll(/OR REPLACE FUNCTION public\.(\w+)/gi),
    ].map((match) => match[1]);
    expect(functions).toEqual(['save_billing_payment']);
    const earlier = readdirSync('supabase/migrations').filter(
      (file) => file < PAYMENTS && file.endsWith('.sql')
    );
    expect(earlier.length).toBeGreaterThan(300);
    for (const file of earlier) {
      expect(readMigration(file)).not.toContain('save_billing_payment');
    }
  });
});

describe('[BIL-012] a payment reported twice, in the stand-in tests use', () => {
  it.each(Object.entries(PAYMENT_REPORTS))(
    '%s',
    (_, { first, second, conflicts, saved }) => {
      const rows: Report[] = [];
      expect(saveBillingPayment(rows, first)).toEqual([]);
      expect(saveBillingPayment(rows, second)).toEqual(conflicts);
      const { id, created_at, ...row } = rows[0];
      expect(id && created_at).toBeTruthy();
      expect(rows).toHaveLength(1);
      expect(row).toEqual(inMemory(saved));
    }
  );
});

describe.skipIf(!canRunPostgres)('[BIL-012] payments, in SQL', () => {
  const { start, stop, sql, session } = scratchPostgres('billing-payments');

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

  it.each(Object.entries(PAYMENT_REPORTS))(
    'a payment reported twice: %s',
    (_, { first, second, conflicts, saved }) => {
      sql('postgres', 'DELETE FROM billing_payments;');
      expect(sql('postgres', save(first))).toBe('');
      expect(sql('postgres', save(second))).toBe(conflicts.join(','));
      const { p_account_id, p_paid_at, ...facts } = saved;
      expect(
        JSON.parse(
          sql(
            'postgres',
            `SELECT json_agg(jsonb_strip_nulls(to_jsonb(p)
               - '{id,account_id,created_at,updated_at,paid_at}'::text[]
               || jsonb_build_object('workspace', a.name, 'paid', p.paid_at =
                    ${quote(String(p_paid_at ?? '2000-01-01'))}::timestamptz)))
             FROM billing_payments p JOIN accounts a ON a.id = p.account_id;`
          )
        )
      ).toEqual([
        {
          ...Object.fromEntries(
            Object.entries(facts).map(([name, value]) => [name.slice(2), value])
          ),
          workspace: p_account_id,
          ...(p_paid_at ? { paid: true } : {}),
        },
      ]);
    }
  );

  it('is one payment per gateway, whatever its id', () => {
    sql('postgres', save(plan('same_id', { p_amount: 79900 })));
    expect(
      sql(
        'postgres',
        save(plan('same_id', { p_gateway: 'stripe', p_amount: 1900 }))
      )
    ).toBe('');
    expect(
      sql(
        'postgres',
        `SELECT gateway, amount FROM billing_payments
         WHERE payment_id = 'same_id' ORDER BY gateway;`
      )
    ).toBe('razorpay|79900\nstripe|1900');
  });

  it('gives a payment two workspaces report at once to one of them', async () => {
    const reports = Array.from({ length: 12 }, (_, i) =>
      session(
        'postgres',
        save(
          plan('raced', {
            p_account_id: i % 2 ? 'Acme' : 'Beta',
            p_amount: i % 2 ? 79900 : 100,
          })
        )
      )
    );
    const answers = await Promise.all(reports);
    expect(answers.filter((answer) => answer === '')).toHaveLength(6);
    expect(
      answers.filter((answer) => answer === 'workspace,amount')
    ).toHaveLength(6);
    expect(
      sql(
        'postgres',
        `SELECT a.name, p.amount FROM billing_payments p
         JOIN accounts a ON a.id = p.account_id WHERE payment_id = 'raced';`
      )
    ).toBe(answers[1] === '' ? 'Acme|79900' : 'Beta|100');
  });

  it('puts together what events arriving at once report', async () => {
    expect(
      await Promise.all(
        [
          { p_amount: 79900, p_currency: 'INR' },
          { p_invoice_id: 'inv_1' },
          { p_order_id: 'order_1' },
          { p_subscription_id: 'sub_1' },
        ].map((facts) => session('postgres', save(plan('gathered', facts))))
      )
    ).toEqual(['', '', '', '']);
    expect(
      sql(
        'postgres',
        `SELECT order_id, subscription_id, invoice_id, amount, currency
         FROM billing_payments WHERE payment_id = 'gathered';`
      )
    ).toBe('order_1|sub_1|inv_1|79900|INR');
  });

  it('accepts the report again once the database owner corrects the row', () => {
    const report = save(plan('disputed', { p_amount: 79900 }));
    sql('postgres', save(plan('disputed', { p_account_id: 'Beta' })));
    expect(sql('postgres', report)).toBe('workspace');
    sql(
      'postgres',
      `UPDATE billing_payments SET account_id = ${key('Acme')}
       WHERE payment_id = 'disputed';`
    );
    expect(sql('postgres', report)).toBe('');
    expect(
      sql(
        'postgres',
        `SELECT a.name, p.amount FROM billing_payments p
         JOIN accounts a ON a.id = p.account_id WHERE payment_id = 'disputed';`
      )
    ).toBe('Acme|79900');
  });

  it('is written through the function alone, even by the server', () => {
    for (const statement of [
      `INSERT INTO billing_payments (account_id, kind, gateway, payment_id)
       VALUES (${key('Beta')}, 'subscription', 'razorpay', 'direct')`,
      `UPDATE billing_payments SET account_id = ${key('Beta')}`,
      'DELETE FROM billing_payments',
    ]) {
      expect(() =>
        sql('postgres', `SET ROLE service_role; ${statement};`)
      ).toThrow(/permission denied/);
    }
    expect(
      sql(
        'postgres',
        'SET ROLE service_role; SELECT count(*) >= 0 FROM billing_payments;'
      )
    ).toBe('t');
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
      expect(() =>
        sql('postgres', save(plan('mine')).replace('service_role', role))
      ).toThrow(/permission denied/);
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
    for (const facts of [
      { p_gateway: 'paypal' },
      { p_gateway: 'stripe', p_kind: 'unmatched' },
    ]) {
      expect(() => sql('postgres', save(plan('pay_2', facts)))).toThrow(
        /violates check constraint/
      );
    }
  });

  it('counts refunds recorded before it as Razorpay ones', () => {
    sql('postgres', refund('rfnd_after'));
    expect(
      sql('postgres', 'SELECT DISTINCT gateway FROM payment_refunds;')
    ).toBe('razorpay');
  });

  it("goes with its workspace, and leaves another workspace's", () => {
    sql('postgres', 'DELETE FROM billing_payments;');
    sql('postgres', save(plan('pay_3')));
    sql('postgres', save(plan('pay_beta', { p_account_id: 'Beta' })));
    sql('postgres', `DELETE FROM accounts WHERE id = ${key('Acme')};`);
    expect(sql('postgres', 'SELECT payment_id FROM billing_payments;')).toBe(
      'pay_beta'
    );
  });
});
