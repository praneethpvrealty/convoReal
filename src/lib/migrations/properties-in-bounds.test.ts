import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  latestFunction,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const NAME = 'properties_in_bounds';
const ACCOUNT = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const AGENT = '00000000-0000-4000-8000-000000000011';
const VIEWER = '00000000-0000-4000-8000-000000000012';
const OUTSIDER = '00000000-0000-4000-8000-000000000013';

const BOXES = [
  [10.05, 10.15, 20.7, 20.8],
  [10.1234567, 10.1534567, 20.7054321, 20.7654321],
  [10.1, 10.1, 20.7, 20.7],
  [-1, 1, -1, 1],
];

const call = (account: string, box: number[]) =>
  `properties_in_bounds('${account}', ${box.join(', ')})`;

const direct = (account: string, [a, b, c, d]: number[]) =>
  `properties WHERE account_id = '${account}' AND latitude >= ${a} AND latitude <= ${b} AND longitude >= ${c} AND longitude <= ${d}`;

describe.skipIf(!canRunPostgres)(
  '[PRP-105] properties_in_bounds on Postgres',
  () => {
    const db = scratchPostgres('properties-in-bounds');
    const admin = (sql: string) => db.sql(NAME, sql);
    const as = (user: string, sql: string) =>
      admin(`BEGIN;
        SET LOCAL ROLE authenticated;
        SET LOCAL "request.jwt.claim.sub" = '${user}';
        ${sql};
        COMMIT;`);

    beforeAll(() => {
      db.start();
      db.sql('postgres', `CREATE DATABASE ${NAME};`);
      admin(`${AUTH_SCHEMA}
        CREATE ROLE service_role BYPASSRLS;
        CREATE TABLE accounts (id uuid PRIMARY KEY);
        CREATE TABLE profiles (
          user_id uuid PRIMARY KEY, account_id uuid,
          org_role org_role_enum NOT NULL, team_id uuid,
          is_read_only boolean NOT NULL DEFAULT false
        );
        CREATE TABLE properties (
          id int PRIMARY KEY, account_id uuid NOT NULL, status text,
          latitude double precision, longitude double precision
        );
        GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
        GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
        ${latestFunction('is_account_member')}
        ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
        CREATE POLICY properties_select ON properties FOR SELECT
          USING (is_account_member(account_id));
        ${readMigration('20261230180943_properties_in_bounds.sql')}
        INSERT INTO accounts VALUES ('${ACCOUNT}'), ('${OTHER}');
        INSERT INTO profiles VALUES
          ('${AGENT}', '${ACCOUNT}', 'org_agent', NULL, false),
          ('${VIEWER}', '${ACCOUNT}', 'org_agent', NULL, true),
          ('${OUTSIDER}', '${OTHER}', 'org_manager', NULL, false);
        INSERT INTO properties
          SELECT n, CASE WHEN n % 5 = 0 THEN '${OTHER}'::uuid ELSE '${ACCOUNT}'::uuid END,
            CASE WHEN n % 3 = 0 THEN 'Sold' ELSE 'Available' END,
            CASE WHEN n % 19 = 0 THEN NULL ELSE 10 + (n % 23) * 0.01 END,
            20.6 + (n % 29) * 0.01
          FROM generate_series(1, 400) n;
        INSERT INTO properties VALUES
          (1001, '${ACCOUNT}', 'Available', 10.1234567, 20.7654321),
          (1002, '${ACCOUNT}', 'Available', 10.1, 20.7);`);
    }, 60_000);

    afterAll(() => db.stop());

    it.each(BOXES.map((box) => [box]))(
      'returns the rows the column filters returned for %j',
      (box) => {
        for (const user of [AGENT, VIEWER]) {
          for (const rest of ['', "status = 'Available'"]) {
            const ids = (from: string, join: string) =>
              as(
                user,
                `SELECT id FROM ${from} ${rest && `${join} ${rest}`} ORDER BY id`
              );
            expect(ids(call(ACCOUNT, box), 'WHERE')).toBe(
              ids(direct(ACCOUNT, box), 'AND')
            );
          }
        }
      }
    );

    it('includes a listing exactly on the edge, at full precision', () => {
      expect(
        as(
          AGENT,
          `SELECT id FROM ${call(ACCOUNT, BOXES[1])} WHERE id > 1000 ORDER BY id`
        )
      ).toBe('1001');
    });

    it('shows a member nothing of another account, whichever account is named', () => {
      const wide = [-90, 90, -180, 180];
      const accounts = (user: string, account: string) =>
        as(user, `SELECT DISTINCT account_id FROM ${call(account, wide)}`);
      expect(accounts(AGENT, ACCOUNT)).toBe(ACCOUNT);
      expect(accounts(AGENT, OTHER)).toBe('');
      expect(accounts(OUTSIDER, ACCOUNT)).toBe('');
      expect(accounts(OUTSIDER, OTHER)).toBe(OTHER);
    });

    it('is closed to a signed-out visitor', () => {
      expect(() =>
        admin(`SET ROLE anon; SELECT * FROM ${call(ACCOUNT, BOXES[0])}`)
      ).toThrow('permission denied for function');
    });

    it('is inlined, so the filters on top reach the table', () => {
      const plan = as(
        AGENT,
        `EXPLAIN SELECT id FROM ${call(ACCOUNT, BOXES[0])} WHERE status = 'Available'`
      );
      expect(plan).toContain('on properties');
      expect(plan).not.toContain('Function Scan');
    });
  }
);
