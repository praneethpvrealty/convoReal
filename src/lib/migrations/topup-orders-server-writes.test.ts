import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const MIGRATION = '20261228132040_topup_orders_server_writes.sql';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

describe('[BIL-010] top-up orders, as written', () => {
  it('leaves the client roles no write privilege, without a DROP', () => {
    const sql = readMigration(MIGRATION);
    expect(sql).toMatch(
      /REVOKE INSERT, UPDATE, DELETE, TRUNCATE\s+ON public\.razorpay_orders FROM anon, authenticated;/
    );
    expect(sql).not.toMatch(/\bDROP\b/i);
  });
});

const schema = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE razorpay_orders (
  order_id text PRIMARY KEY, account_id uuid, status text, payment_id text
);
CREATE TABLE credit_transactions (
  account_id uuid, type text, payment_gateway text,
  gateway_order_id text, gateway_payment_id text
);
GRANT ALL ON razorpay_orders TO anon, authenticated, service_role;
INSERT INTO razorpay_orders VALUES
  ('credited', '${A}', 'created', NULL),
  ('already_paid', '${A}', 'paid', 'pay_kept'),
  ('abandoned', '${A}', 'created', NULL),
  ('other_workspace', '${B}', 'created', NULL),
  ('not_a_purchase', '${A}', 'created', NULL),
  ('not_razorpay', '${A}', 'created', NULL);
INSERT INTO credit_transactions VALUES
  ('${A}', 'purchase', 'razorpay', 'credited', 'pay_1'),
  ('${A}', 'purchase', 'razorpay', 'already_paid', 'pay_2'),
  ('${A}', 'purchase', 'razorpay', 'other_workspace', 'pay_3'),
  ('${A}', 'refund', 'razorpay', 'not_a_purchase', 'pay_4'),
  ('${A}', 'purchase', 'stripe', 'not_razorpay', 'pay_5');
`;

describe.skipIf(!canRunPostgres)('[BIL-010] top-up orders, run', () => {
  const pg = scratchPostgres('topup-orders');

  beforeAll(() => {
    pg.start();
    pg.sql('postgres', schema);
    pg.sql('postgres', readMigration(MIGRATION));
    pg.sql('postgres', readMigration(MIGRATION));
  }, 60_000);
  afterAll(() => pg.stop());

  it('marks paid only the orders whose credits their own workspace has', () => {
    expect(
      pg
        .sql(
          'postgres',
          `SELECT order_id || ' ' || status || ' ' || COALESCE(payment_id, '-')
           FROM razorpay_orders ORDER BY order_id;`
        )
        .split('\n')
    ).toEqual([
      'abandoned created -',
      'already_paid paid pay_kept',
      'credited paid pay_1',
      'not_a_purchase created -',
      'not_razorpay created -',
      'other_workspace created -',
    ]);
  });

  it.each(['anon', 'authenticated'])('lets %s read but not write', (role) => {
    const as = (statement: string) =>
      pg.sql(
        'postgres',
        `BEGIN; SET LOCAL ROLE ${role}; ${statement}; ROLLBACK;`
      );

    expect(as('SELECT count(*) FROM razorpay_orders')).toBe('6');
    for (const write of [
      `INSERT INTO razorpay_orders VALUES ('new', '${A}', 'created', NULL)`,
      `UPDATE razorpay_orders SET status = 'paid'`,
      'DELETE FROM razorpay_orders',
    ]) {
      expect(() => as(write)).toThrow(/permission denied/);
    }
  });

  it('still lets the server write', () => {
    expect(
      pg.sql(
        'postgres',
        `BEGIN; SET LOCAL ROLE service_role;
         INSERT INTO razorpay_orders VALUES ('new', '${A}', 'created', NULL);
         SELECT count(*) FROM razorpay_orders; ROLLBACK;`
      )
    ).toBe('7');
  });
});
