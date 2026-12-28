import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const TABLE = '063_create_property_document_requests.sql';
const MIGRATION = '20261228112500_document_requests_server_only.sql';

const ACCOUNT = '11111111-1111-1111-1111-111111111111';
const LISTING = '22222222-2222-2222-2222-222222222222';
const MEMBER = '33333333-3333-3333-3333-333333333333';

describe('[DOC-005] document requests, as written', () => {
  it('refuses every direct insert without dropping the policy', () => {
    const sql = readMigration(MIGRATION);
    expect(sql).toMatch(
      /ALTER POLICY "Public can insert document requests" ON property_document_requests\s+WITH CHECK \(false\);/
    );
    expect(sql).not.toMatch(/\bDROP\b/i);
  });
});

const schema = `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE accounts (id uuid PRIMARY KEY);
CREATE TABLE properties (id uuid PRIMARY KEY, account_id uuid);
CREATE TABLE profiles (user_id uuid PRIMARY KEY, account_id uuid);
INSERT INTO accounts VALUES ('${ACCOUNT}');
INSERT INTO properties VALUES ('${LISTING}', '${ACCOUNT}');
INSERT INTO profiles VALUES ('${MEMBER}', '${ACCOUNT}');
${readMigration(TABLE)}
GRANT SELECT, INSERT ON property_document_requests TO anon, authenticated, service_role;
GRANT SELECT ON profiles TO authenticated;
`;

const insertAs = (role: string, status: string) => `
BEGIN;
SELECT set_config('request.jwt.claim.sub', '${role === 'authenticated' ? MEMBER : ''}', true) \\g /dev/null
SET LOCAL ROLE ${role};
INSERT INTO property_document_requests
  (property_id, account_id, requester_name, requester_phone, status)
VALUES ('${LISTING}', '${ACCOUNT}', 'Test Buyer', '919999999999', '${status}');
RESET ROLE;
SELECT count(*) FROM property_document_requests;
ROLLBACK;`;

describe.skipIf(!canRunPostgres)('[DOC-005] document requests, run', () => {
  const pg = scratchPostgres('document-requests');

  beforeAll(() => {
    pg.start();
    pg.sql('postgres', schema);
    pg.sql('postgres', readMigration(MIGRATION));
    pg.sql('postgres', readMigration(MIGRATION));
  }, 60_000);
  afterAll(() => pg.stop());

  it.each([
    ['anon', 'pending'],
    ['anon', 'approved'],
    ['authenticated', 'pending'],
    ['authenticated', 'approved'],
  ])('refuses a %s insert of a %s request', (role, status) => {
    expect(() => pg.sql('postgres', insertAs(role, status))).toThrow(
      /violates row-level security policy/
    );
  });

  it('still lets the server create one', () => {
    expect(pg.sql('postgres', insertAs('service_role', 'approved'))).toBe('1');
  });
});
