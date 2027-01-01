import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { financialYearFor } from '@/lib/invoices/financial-year';
import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const INVOICES = '20270101173000_billing_invoices.sql';
const SELLER_GSTIN = '29ABCDE1234F1ZW';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE credit_packages (key text, credits int);
CREATE TABLE razorpay_orders (
  order_id text, account_id uuid, package_key text, amount int
);
CREATE TABLE marketplace_items (id uuid PRIMARY KEY, name text);
CREATE TABLE account_marketplace_items (
  account_id uuid, marketplace_item_id uuid, razorpay_order_id text
);
CREATE TABLE payment_refunds (razorpay_payment_id text, status text);
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
${latestFunction('update_updated_at_column')}
INSERT INTO credit_packages VALUES ('pro', 500);
INSERT INTO marketplace_items VALUES (${key('flow')}, 'Site visits');
`;

describe('[BIL-015] the GST invoice migration', () => {
  it('only adds, and has no statement the Supabase connector holds back', () => {
    const sql = readMigration(INVOICES).replace(/--.*$/gm, '');
    expect(sql).not.toMatch(/\bDROP\b/i);
    const written = [
      ...sql.matchAll(
        /\b(?:ALTER TABLE|INSERT INTO|DELETE FROM) (?:public\.)?(\w+)|\bUPDATE (?:public\.)?(\w+)\s+SET\b/gi
      ),
    ].map(([, table, updated]) => table ?? updated);
    expect(new Set(written)).toEqual(
      new Set([
        'billing_invoice_seller',
        'billing_invoice_series',
        'billing_invoices',
      ])
    );
  });
});

describe.skipIf(!canRunPostgres)('[BIL-015] our invoices, in SQL', () => {
  const { start, stop, sql } = scratchPostgres('billing-invoices');
  const run = (statement: string) => sql('postgres', `${statement};`);
  const asServer = (statement: string) =>
    run(`SET ROLE service_role; ${statement}`);
  const issue = (payment: string) =>
    asServer(`SELECT issue_billing_invoice('razorpay', ${quote(payment)})`);
  const invoice = (payment: string, columns: string) =>
    run(
      `SELECT concat_ws(' | ', ${columns}) FROM billing_invoices i
       JOIN billing_payments p ON p.id = i.billing_payment_id
       WHERE p.payment_id = ${quote(payment)}`
    );
  const workspace = (name: string, state: string | null) =>
    run(
      `INSERT INTO accounts VALUES (${key(name)}, ${quote(name)});
       INSERT INTO billing_details
         (account_id, billing_name, address_lines, country, state_code)
       VALUES (${key(name)}, ${quote(`${name} Realty`)}, ARRAY['1 Road'],
         ${state ? "'India'" : "'Nepal'"}, ${quote(state)})`
    );
  const pay = (name: string, payment: string, amount = 58882) =>
    run(
      `INSERT INTO razorpay_orders
         (order_id, account_id, package_key, amount, taxable_amount, gst_rate, gst_amount)
       VALUES (${quote(`o_${payment}`)}, ${key(name)}, 'pro', 58882, 49900, 18, 8982);
       INSERT INTO billing_payments
         (account_id, kind, gateway, payment_id, order_id, amount, currency)
       VALUES (${key(name)}, 'credit_topup', 'razorpay', ${quote(payment)},
         ${quote(`o_${payment}`)}, ${amount}, 'INR')`
    );
  const lastNumber = () =>
    Number(
      run('SELECT COALESCE(max(last_number), 0) FROM billing_invoice_series')
    );
  const switchTo = (on: boolean) =>
    asServer(`UPDATE billing_invoice_seller SET issuing = ${on}`);

  beforeAll(() => {
    start();
    sql('postgres', SCHEMA);
    for (const file of [
      '20261230182500_billing_payments.sql',
      '20270101103807_billing_details.sql',
      '20270101140501_order_gst.sql',
      INVOICES,
      INVOICES,
    ]) {
      sql('postgres', readMigration(file));
    }
    workspace('Acme', '29');
    workspace('Beta', '27');
    workspace('Kathmandu', null);
  }, 60_000);

  afterAll(stop);

  it('issues nothing until our own details are saved and switched on', () => {
    pay('Acme', 'first');
    expect(issue('first')).toBe('off');
    asServer(
      `INSERT INTO billing_invoice_seller
         (legal_name, address_lines, gstin, sac, number_prefix)
       VALUES ('Seller', ARRAY['2 Road'], ${quote(SELLER_GSTIN)}, '9984', 'CR')`
    );
    expect(issue('first')).toBe('off');
    expect(lastNumber()).toBe(0);
    switchTo(true);
  });

  it('splits the GST in two for a customer in our own State', () => {
    expect(issue('first')).toBe('issued');
    const year = financialYearFor(
      new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
    ).slice(2);
    expect(
      invoice(
        'first',
        'invoice_number, customer_name, place_of_supply_code, description, taxable_amount, cgst, sgst, igst, total'
      )
    ).toBe(
      `CR/${year}/00001 | Acme Realty | 29 | 500 AI credits | 49900 | 4491 | 4491 | 0 | 58882`
    );
  });

  it('charges IGST to a customer in another State', () => {
    pay('Beta', 'other-state');
    expect(issue('other-state')).toBe('issued');
    expect(
      invoice('other-state', 'right(invoice_number, 5), cgst, sgst, igst')
    ).toBe('00002 | 0 | 0 | 8982');
  });

  it('issues one invoice however often the payment is reported', () => {
    expect(issue('first')).toBe('issued');
    expect(run('SELECT count(*) FROM billing_invoices')).toBe('2');
    expect(lastNumber()).toBe(2);
  });

  it('invoices a flow by its name', () => {
    run(
      `INSERT INTO account_marketplace_items
         (account_id, marketplace_item_id, razorpay_order_id, taxable_amount, gst_rate, gst_amount)
       VALUES (${key('Acme')}, ${key('flow')}, 'o_flow', 10000, 18, 1800);
       INSERT INTO billing_payments
         (account_id, kind, gateway, payment_id, order_id, amount, currency)
       VALUES (${key('Acme')}, 'marketplace', 'razorpay', 'flow', 'o_flow', 11800, 'INR')`
    );
    expect(issue('flow')).toBe('issued');
    expect(invoice('flow', 'description, total')).toBe(
      'WhatsApp flow: Site visits | 11800'
    );
  });

  it('uses no number for a payment it cannot invoice, and lists why', () => {
    const before = lastNumber();
    run(`INSERT INTO accounts VALUES (${key('New')}, 'New')`);
    pay('New', 'no-details');
    pay('Kathmandu', 'abroad');
    pay('Acme', 'short', 49900);
    pay('Acme', 'paid-back');
    run("INSERT INTO payment_refunds VALUES ('paid-back', 'processed')");
    run(
      `INSERT INTO billing_payments (account_id, kind, gateway, payment_id, amount, currency)
       VALUES (${key('Acme')}, 'subscription', 'razorpay', 'plan', 249900, 'INR')`
    );
    const reasons = {
      'no-details': 'no_details',
      abroad: 'outside_india',
      short: 'amount_differs',
      'paid-back': 'refunded',
    };
    for (const [payment, reason] of Object.entries(reasons)) {
      expect(issue(payment)).toBe(reason);
    }
    expect(issue('plan')).toBe('no_gst');
    expect(lastNumber()).toBe(before);
    expect(
      asServer(
        "SELECT payment_id || ' ' || hold FROM billing_payments_without_invoice() ORDER BY 1"
      )
        .split('\n')
        .sort()
    ).toEqual(
      Object.entries(reasons)
        .map((pair) => pair.join(' '))
        .sort()
    );
  });

  it('keeps an issued invoice as it was', () => {
    const before = invoice('first', 'i.*');
    run(
      `UPDATE billing_details SET billing_name = 'Renamed';
       UPDATE billing_invoice_seller SET legal_name = 'Renamed'`
    );
    expect(invoice('first', 'i.*')).toBe(before);
    expect(() => run('UPDATE billing_invoices SET total = total')).toThrow(
      /cannot be changed/
    );
  });

  it('never uses a number again, even one deleted with its workspace', () => {
    const before = lastNumber();
    pay('Beta', 'last');
    issue('last');
    run(`DELETE FROM accounts WHERE id = ${key('Beta')}`);
    expect(invoice('last', 'total')).toBe('');
    pay('Acme', 'after');
    issue('after');
    expect(invoice('after', 'right(invoice_number, 5)')).toBe(
      String(before + 2).padStart(5, '0')
    );
  });

  it.each(['anon', 'authenticated'])('lets %s do nothing', (role) => {
    for (const statement of [
      'SELECT * FROM billing_invoices',
      'SELECT * FROM billing_invoice_seller',
      'SELECT * FROM billing_invoice_series',
      "SELECT issue_billing_invoice('razorpay', 'first')",
      'SELECT * FROM billing_payments_without_invoice()',
    ]) {
      expect(() => run(`SET ROLE ${role}; ${statement}`)).toThrow(
        /permission denied/
      );
    }
  });

  it('lets the server make an invoice only through the function', () => {
    for (const statement of [
      'DELETE FROM billing_invoices',
      'UPDATE billing_invoices SET total = 1',
      'INSERT INTO billing_invoices DEFAULT VALUES',
      'UPDATE billing_invoice_series SET last_number = 1',
    ]) {
      expect(() => asServer(statement)).toThrow(/permission denied/);
    }
  });
});
