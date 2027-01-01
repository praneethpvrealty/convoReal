import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const GST = '20270101140501_order_gst.sql';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE razorpay_orders (
  order_id text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id),
  amount integer NOT NULL, status text, package_key text
);
CREATE TABLE account_marketplace_items (
  id text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id),
  status text, razorpay_order_id text
);
GRANT ALL ON razorpay_orders, account_marketplace_items TO service_role;
INSERT INTO accounts VALUES (${key('Acme')}, 'Acme');
INSERT INTO razorpay_orders VALUES
  ('before', ${key('Acme')}, 49900, 'created', 'pro');
INSERT INTO account_marketplace_items VALUES
  ('bought_before', ${key('Acme')}, 'provisioned', 'order_0'),
  ('flow', ${key('Acme')}, 'provisioned', NULL);
`;

describe('[BIL-014] the GST migration', () => {
  it('only adds to the two tables that hold an order, and changes no row', () => {
    const sql = readMigration(GST).replace(/--.*$/gm, '');
    expect(sql).not.toMatch(/\b(?:DROP|UPDATE|INSERT|DELETE)\b/i);
    expect(sql).not.toMatch(/CREATE OR REPLACE/i);
    expect(
      new Set(
        [...sql.matchAll(/ALTER TABLE (\S+)/gi)].map(([, table]) => table)
      )
    ).toEqual(
      new Set(['public.razorpay_orders', 'public.account_marketplace_items'])
    );
  });
});

describe.skipIf(!canRunPostgres)(
  '[BIL-014] the GST in an order, in SQL',
  () => {
    const { start, stop, sql } = scratchPostgres('order-gst');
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

    const buyFlow = (gst: string) =>
      sql(
        'postgres',
        `SET ROLE service_role;
       UPDATE account_marketplace_items
       SET razorpay_order_id = 'order_1',
           (taxable_amount, gst_rate, gst_amount) = (${gst})
       WHERE id = 'flow';`
      );

    it('keeps the GST of a flow beside its order, and leaves earlier ones', () => {
      sql(
        'postgres',
        "UPDATE account_marketplace_items SET status = 'enabled' WHERE id = 'bought_before';"
      );
      buyFlow('49900, 18, 8982');
      expect(
        sql(
          'postgres',
          `SELECT concat_ws(' ', id, status, taxable_amount, gst_rate, gst_amount)
         FROM account_marketplace_items ORDER BY id;`
        )
      ).toBe('bought_before enabled\nflow provisioned 49900 18.00 8982');
    });

    it.each([
      ['part of it is missing', '49900, 18, NULL'],
      ['the price is missing', 'NULL, 18, 8982'],
      ['it is less than none', '49900, 18, -1'],
    ])('refuses the GST of a flow when %s', (_, gst) => {
      expect(() => buyFlow(gst)).toThrow(
        /account_marketplace_items_gst_complete/
      );
    });
  }
);
