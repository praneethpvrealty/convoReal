import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const GST = '20270101140501_topup_order_gst.sql';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE razorpay_orders (
  order_id text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id),
  amount integer NOT NULL, status text, package_key text
);
GRANT ALL ON razorpay_orders TO service_role;
INSERT INTO accounts VALUES (${key('Acme')}, 'Acme');
INSERT INTO razorpay_orders VALUES
  ('before', ${key('Acme')}, 49900, 'created', 'pro');
`;

describe('[BIL-014] the top-up GST migration', () => {
  it('only adds to the top-up orders, and changes no row', () => {
    const sql = readMigration(GST).replace(/--.*$/gm, '');
    expect(sql).not.toMatch(/\b(?:DROP|UPDATE|INSERT|DELETE)\b/i);
    expect(sql).not.toMatch(/CREATE OR REPLACE/i);
    expect(
      new Set(
        [...sql.matchAll(/ALTER TABLE (\S+)/gi)].map(([, table]) => table)
      )
    ).toEqual(new Set(['public.razorpay_orders']));
  });
});

describe.skipIf(!canRunPostgres)('[BIL-014] top-up GST, in SQL', () => {
  const { start, stop, sql } = scratchPostgres('topup-order-gst');
  const order = (id: string, amount: number, gst: string) =>
    sql(
      'postgres',
      `SET ROLE service_role;
       INSERT INTO razorpay_orders
         (order_id, account_id, amount, taxable_amount, gst_rate, gst_amount)
       VALUES ('${id}', ${key('Acme')}, ${amount}, ${gst});`
    );
  const show = (id: string) =>
    sql(
      'postgres',
      `SELECT concat_ws(' ', amount, taxable_amount, gst_rate, gst_amount)
       FROM razorpay_orders WHERE order_id = '${id}';`
    );

  beforeAll(() => {
    start();
    sql('postgres', SCHEMA);
    sql('postgres', readMigration(GST));
    sql('postgres', readMigration(GST));
  }, 60_000);

  afterAll(stop);

  it('leaves an earlier order as it was, and lets it be paid', () => {
    sql(
      'postgres',
      "UPDATE razorpay_orders SET status = 'paid' WHERE order_id = 'before';"
    );
    expect(show('before')).toBe('49900');
  });

  it('keeps how a total is made up', () => {
    order('with_gst', 58_882, '49900, 18, 8982');
    expect(show('with_gst')).toBe('58882 49900 18.00 8982');
    order('without_gst', 49_900, '49900, 0, 0');
    expect(show('without_gst')).toBe('49900 49900 0.00 0');
  });

  it.each([
    ['does not add up', '49900, 18, 8981'],
    ['leaves the price out', 'NULL, 18, 8982'],
    ['leaves the rate out', '49900, NULL, 8982'],
    ['leaves the GST out', '49900, 18, NULL'],
    ['has less than no GST', '58883, 18, -1'],
  ])('refuses one that %s', (_, gst) => {
    expect(() => order('wrong', 58_882, gst)).toThrow(
      /razorpay_orders_gst_adds_up/
    );
  });
});
