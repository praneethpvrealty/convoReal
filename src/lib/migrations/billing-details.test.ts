import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const DETAILS = '20270101103807_billing_details.sql';

const SCHEMA = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
${latestFunction('update_updated_at_column')}
INSERT INTO accounts VALUES (${key('Acme')}, 'Acme'), (${key('Beta')}, 'Beta');
`;

interface Row {
  name: string;
  address: string;
  country: string;
  state: string | null;
  gstin: string | null;
}

const row = (changes: Partial<Row> = {}): Row => ({
  name: 'Acme Realty',
  address: "ARRAY['12 MG Road']",
  country: 'India',
  state: '29',
  gstin: null,
  ...changes,
});

const insert = (account: string, r: Row) =>
  `INSERT INTO billing_details
     (account_id, billing_name, address_lines, country, state_code, gstin)
   VALUES (${key(account)}, ${quote(r.name)}, ${r.address}, ${quote(r.country)},
     ${quote(r.state)}, ${quote(r.gstin)})`;

describe('[BIL-013] the billing details migration', () => {
  it('only adds, and has no statement the Supabase connector holds back', () => {
    const sql = readMigration(DETAILS).replace(/--.*$/gm, '');
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).not.toMatch(
      /\b(?:ALTER|UPDATE|INSERT INTO) (?:TABLE )?public\.(?!billing_details\b)/i
    );
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION/i);
  });
});

describe.skipIf(!canRunPostgres)('[BIL-013] billing details, in SQL', () => {
  const { start, stop, sql } = scratchPostgres('billing-details');
  const asServer = (statement: string) =>
    sql('postgres', `SET ROLE service_role; ${statement};`);

  beforeAll(() => {
    start();
    sql('postgres', SCHEMA);
    sql('postgres', readMigration(DETAILS));
    sql('postgres', readMigration(DETAILS));
  }, 60_000);

  afterAll(stop);

  it.each(['anon', 'authenticated'])(
    'lets %s read and write nothing, whoever they are',
    (role) => {
      for (const statement of [
        'SELECT * FROM billing_details',
        insert('Acme', row()),
        "UPDATE billing_details SET billing_name = 'x'",
        'DELETE FROM billing_details',
      ]) {
        expect(() =>
          sql('postgres', `SET ROLE ${role}; ${statement};`)
        ).toThrow(/permission denied/);
      }
    }
  );

  it.each<[string, Partial<Row>]>([
    ['an empty name', { name: ' ' }],
    ['no address line', { address: "'{}'" }],
    ['seven address lines', { address: "array_fill('a'::text, ARRAY[7])" }],
    ['an empty country', { country: ' ', state: null }],
    ['India without a State', { state: null }],
    ['a State abroad', { country: 'Singapore' }],
    ['a State that is not a code', { state: 'KA' }],
    ['a GSTIN of another State', { gstin: '27ABCDE1234F1Z0' }],
    [
      'a GSTIN abroad',
      { country: 'Singapore', state: null, gstin: '29ABCDE1234F1ZW' },
    ],
  ])('refuses %s', (_, changes) => {
    expect(() => asServer(insert('Acme', row(changes)))).toThrow(
      /violates check constraint/
    );
  });

  it('keeps one row per workspace, which goes when the workspace does', () => {
    asServer(insert('Acme', row({ gstin: '29ABCDE1234F1ZW' })));
    asServer(insert('Beta', row({ country: 'Singapore', state: null })));
    expect(() => asServer(insert('Acme', row()))).toThrow(/duplicate key/);

    sql('postgres', `DELETE FROM accounts WHERE id = ${key('Acme')};`);
    expect(
      sql('postgres', 'SELECT country, account_id FROM billing_details;')
    ).toBe(`Singapore|${sql('postgres', `SELECT ${key('Beta')};`)}`);
  });

  it('notes when the details last changed', () => {
    sql(
      'postgres',
      `UPDATE accounts SET name = name;
       INSERT INTO accounts VALUES (${key('Gamma')}, 'Gamma');`
    );
    asServer(
      insert('Gamma', row())
        .replace(
          'INSERT INTO billing_details\n     (',
          'INSERT INTO billing_details\n     (updated_at, '
        )
        .replace('VALUES (', "VALUES ('2020-01-01', ")
    );
    asServer(
      `UPDATE billing_details SET billing_name = 'Gamma Homes'
       WHERE account_id = ${key('Gamma')}`
    );
    expect(
      sql(
        'postgres',
        `SELECT updated_at > NOW() - INTERVAL '1 minute' FROM billing_details
         WHERE account_id = ${key('Gamma')};`
      )
    ).toBe('t');
  });
});
