import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const db = scratchPostgres('archived_access');

const person = (
  name: string,
  workspace: string,
  role: string,
  readOnly = false
) =>
  `INSERT INTO profiles VALUES (${key(name)}, '${name}', NULL, ${key(workspace)}, '${role === 'org_manager' ? 'owner' : 'agent'}', '${role}', ${readOnly});`;

const MEMBER_READS = {
  agent_digest_log: 'Members can view own account digest log',
  appointment_reminder_log: 'Members can view own account reminder log',
  portal_accounts: 'portal_accounts_select',
  portal_import_items: 'portal_import_items_select',
  property_document_requests:
    'Authenticated users can read their account doc requests',
  razorpay_orders: 'Users can view own razorpay orders',
  sandbox_sender_mappings: 'Account members can view own sandbox mappings',
};

const memberReads = Object.entries(MEMBER_READS)
  .map(
    ([table, policy]) => `
CREATE TABLE ${table} (account_id uuid);
ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
CREATE POLICY "${policy}" ON ${table} FOR SELECT
  USING (account_id IN (SELECT p.account_id FROM profiles p WHERE p.user_id = auth.uid()));
GRANT SELECT ON ${table} TO authenticated;
INSERT INTO ${table} VALUES (${key('open')}), (${key('closed')});`
  )
  .join('\n');

const SCHEMA = `
${AUTH_SCHEMA}
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, owner_user_id uuid,
  status text NOT NULL DEFAULT 'active', archived_at timestamptz, archived_by uuid
);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY, full_name text, email text, account_id uuid,
  account_role account_role_enum, org_role org_role_enum,
  is_read_only boolean NOT NULL DEFAULT false, team_id uuid
);
CREATE TABLE contacts (id uuid PRIMARY KEY, account_id uuid, user_id uuid);
INSERT INTO accounts (id, name, status) VALUES
  (${key('open')}, 'open', 'active'), (${key('closed')}, 'closed', 'archived');
${person('open owner', 'open', 'org_manager')}
${person('open viewer', 'open', 'org_agent', true)}
${person('closed owner', 'closed', 'org_manager')}
${person('closed agent', 'closed', 'org_agent')}
${['is_account_member', 'is_account_writer', 'member_account_ids'].map(latestFunction).join('\n')}
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_profile ON profiles FOR SELECT USING (user_id = auth.uid());
CREATE POLICY accounts_select ON accounts FOR SELECT USING (is_account_member(id));
CREATE POLICY accounts_owner_update ON accounts FOR UPDATE
  USING (id IN (SELECT account_id FROM profiles WHERE user_id = auth.uid() AND account_role = 'owner'));
CREATE POLICY contacts_select ON contacts FOR SELECT
  USING (account_id IN (SELECT member_account_ids()));
CREATE POLICY contacts_delete ON contacts FOR DELETE USING (true);
GRANT SELECT, UPDATE ON accounts TO authenticated;
GRANT SELECT ON profiles TO authenticated;
GRANT SELECT, DELETE ON contacts TO authenticated;
INSERT INTO contacts VALUES
  (${key('open lead')}, ${key('open')}, ${key('open owner')}),
  (${key('closed lead')}, ${key('closed')}, ${key('closed owner')});
${memberReads}
${readMigration('20261229150200_archived_workspace_access.sql')}
`;

const as = (name: string, sql: string): string => {
  try {
    return db.sql(
      'postgres',
      `BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', ${key(name)}::text, true) \\g /dev/null
${sql}
ROLLBACK;`
    );
  } catch (err) {
    const { stderr } = err as { stderr?: Buffer | string };
    return String(stderr ?? err);
  }
};

const REFUSED = 'Only ConvoReal can archive or restore a workspace';

describe.skipIf(!canRunPostgres)(
  '[SAF-006] an archived workspace is closed to its members, in Postgres',
  () => {
    beforeAll(() => {
      db.start();
      db.sql('postgres', SCHEMA);
    }, 60_000);
    afterAll(() => db.stop());

    it('shows its contacts to nobody and leaves an active workspace as it was', () => {
      const count = 'SELECT count(*) FROM contacts;';
      expect(as('closed owner', count)).toBe('0');
      expect(as('closed agent', count)).toBe('0');
      expect(as('open owner', count)).toBe('1');
      expect(as('open viewer', count)).toBe('1');
    });

    it.each(Object.keys(MEMBER_READS))('closes %s as well', (table) => {
      const count = `SELECT count(*) FROM ${table};`;
      expect(as('closed owner', count)).toBe('0');
      expect(as('open viewer', count)).toBe('1');
    });

    it('deletes nothing for an archived or read-only member', () => {
      const remove =
        'WITH gone AS (DELETE FROM contacts RETURNING 1) SELECT count(*) FROM gone;';
      expect(as('closed owner', remove)).toBe('0');
      expect(as('open viewer', remove)).toBe('0');
      expect(as('open owner', remove)).toBe('1');
    });

    it('still tells a member that their own workspace is archived', () => {
      expect(as('closed agent', 'SELECT name, status FROM accounts;')).toBe(
        'closed|archived'
      );
    });

    it('does not let an owner restore, archive or rename an archived workspace', () => {
      expect(
        as(
          'closed owner',
          "UPDATE accounts SET status = 'active', archived_at = NULL;"
        )
      ).toContain(REFUSED);
      expect(
        as('closed owner', "UPDATE accounts SET name = 'renamed';")
      ).toContain(REFUSED);
      expect(
        as('open owner', "UPDATE accounts SET status = 'archived';")
      ).toContain(REFUSED);
      expect(
        as('open owner', "UPDATE accounts SET name = 'new' RETURNING name;")
      ).toBe('new');
    });

    it('still lets the owner of an archived workspace remove members before deleting it', () => {
      expect(
        as(
          'closed owner',
          `SELECT remove_account_member(${key('closed agent')}) IS NOT NULL;`
        )
      ).toBe('t');
      expect(
        as('open viewer', `SELECT remove_account_member(${key('open owner')});`)
      ).toContain('Read-only members cannot make changes');
    });
  }
);
