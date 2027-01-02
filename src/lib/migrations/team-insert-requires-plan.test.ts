import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  alteredPolicyIn,
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestAlteredPolicy,
  latestFunction,
  list,
  migrations,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const PREVIOUS = '20261005083357_workspace_write_read_only_rls.sql';

describe('[BIL-008] teams_insert, as written', () => {
  it('asks for a writable owner or leader and a plan with teams', () => {
    const policy = latestAlteredPolicy('teams', 'teams_insert');
    expect(policy).toContain("is_account_writer(account_id, 'admin')");
    expect(policy).toMatch(
      /AND EXISTS \(\s+SELECT 1 FROM account_plan_limits l\s+WHERE l\.account_id = teams\.account_id AND l\.has_teams\s+\)/
    );
  });
});

const WORKSPACES = {
  Unsubscribed: [null],
  Starter: ['starter'],
  'Solo Pro': ['solo_pro'],
  Team: ['team'],
  Agency: ['agency'],
} as const;

const ROLES = {
  owner: ['org_manager', false],
  leader: ['org_leader', false],
  'read-only owner': ['org_manager', true],
  'read-only leader': ['org_leader', true],
  coordinator: ['org_coordinator', false],
  agent: ['org_agent', false],
  viewer: ['org_agent', true],
} as const;

const SIGNED_OUT = 'nobody signed in';
const workspaces = Object.keys(WORKSPACES);
const withTeams = ['Team', 'Agency'];
const people = Object.fromEntries(
  workspaces.flatMap((workspace) =>
    Object.entries(ROLES).map(([role, [orgRole, readOnly]]) => [
      `${workspace} ${role}`,
      [workspace, orgRole, readOnly] as const,
    ])
  )
);

const planLimits = migrations
  .filter((file) =>
    /create or replace function private\.get_account_plan_limits/i.test(
      readMigration(file)
    )
  )
  .reverse()
  .map(readMigration)
  .join('\n');

const schema = () => `${AUTH_SCHEMA}
CREATE ROLE service_role BYPASSRLS;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT jsonb_build_object('role', current_setting('role')) $$;
CREATE TABLE accounts (
  id uuid PRIMARY KEY, name text, status text NOT NULL DEFAULT 'active'
);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY, name text, account_id uuid, org_role org_role_enum,
  is_read_only boolean NOT NULL
);
CREATE TABLE subscriptions (
  account_id uuid PRIMARY KEY, plan text, status text, billing_cycle text,
  current_period_end timestamptz, pending_plan text,
  pending_plan_effective_at timestamptz
);
CREATE TABLE subscription_extensions (
  account_id uuid, days int, extended_until timestamptz, revoked_at timestamptz
);
CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, account_id uuid,
  leader_id uuid
);
INSERT INTO accounts VALUES ${list(WORKSPACES, (name) => `${key(name)}, ${quote(name)}`)};
INSERT INTO subscriptions (account_id, plan, status)
SELECT * FROM (VALUES ${list(
  WORKSPACES,
  (name, [plan]) => `${key(name)}, ${quote(plan)}, 'active'`
)}) s(account_id, plan, status) WHERE plan IS NOT NULL;
INSERT INTO profiles VALUES ${list(
  people,
  (name, [workspace, orgRole, readOnly]) =>
    `${key(name)}, ${quote(name)}, ${key(workspace)}, '${orgRole}', ${readOnly}`
)};
INSERT INTO teams (name, account_id, leader_id) VALUES ${list(
  WORKSPACES,
  (name) => `'Existing', ${key(name)}, ${key(`${name} leader`)}`
)};
GRANT SELECT ON accounts, subscriptions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON teams TO anon, authenticated;
${['is_account_member', 'is_account_writer'].map(latestFunction).join('\n')}
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY accounts_select ON accounts FOR SELECT USING (is_account_member(id));
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY subscriptions_select ON subscriptions FOR SELECT
  USING (is_account_member(account_id, 'owner'));
${planLimits}
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
CREATE POLICY teams_select ON teams FOR SELECT USING (is_account_member(account_id));
CREATE POLICY teams_insert ON teams FOR INSERT WITH CHECK (false);
CREATE POLICY teams_update ON teams FOR UPDATE USING (false);
CREATE POLICY teams_delete ON teams FOR DELETE USING (false);
${['teams_update', 'teams_delete'].map((name) => latestAlteredPolicy('teams', name)).join('\n')}
`;

const everyInsert = `
CREATE TEMP TABLE attempt (person text, workspace text, created boolean);
DO $$
DECLARE
  who record; target record; created boolean;
BEGIN
  FOR who IN
    SELECT user_id, name FROM profiles UNION ALL SELECT NULL, '${SIGNED_OUT}'
  LOOP
    PERFORM set_config('request.jwt.claim.sub', COALESCE(who.user_id::text, ''), true);
    FOR target IN SELECT id, name FROM accounts LOOP
      EXECUTE 'SET LOCAL ROLE ' || CASE WHEN who.user_id IS NULL THEN 'anon' ELSE 'authenticated' END;
      BEGIN
        INSERT INTO teams (account_id, name) VALUES (target.id, 'New')
        RETURNING true INTO created;
        RAISE EXCEPTION USING ERRCODE = 'ZZ001';
      EXCEPTION
        WHEN SQLSTATE 'ZZ001' THEN NULL;
        WHEN insufficient_privilege THEN created := false;
      END;
      RESET ROLE;
      INSERT INTO attempt VALUES (who.name, target.name, created);
    END LOOP;
  END LOOP;
END $$;
SELECT json_agg(attempt) FROM attempt;
`;

const useExistingTeams = (person: string) => `
BEGIN;
SELECT set_config('request.jwt.claim.sub', ${key(person)}::text, true) \\g /dev/null
SET LOCAL ROLE authenticated;
SELECT count(*) FROM teams;
WITH renamed AS (UPDATE teams SET name = 'Renamed' RETURNING 1) SELECT count(*) FROM renamed;
WITH deleted AS (DELETE FROM teams RETURNING 1) SELECT count(*) FROM deleted;
ROLLBACK;`;

interface Attempt {
  person: string;
  workspace: string;
  created: boolean;
}

describe.skipIf(!canRunPostgres)(
  '[BIL-008] teams, created directly by signed-in people',
  () => {
    const { start, stop, sql } = scratchPostgres('team-insert');
    let before: Attempt[] = [];
    let after: Attempt[] = [];

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('previous', alteredPolicyIn(PREVIOUS, 'teams', 'teams_insert')!);
      sql('postgres', latestAlteredPolicy('teams', 'teams_insert'));
      before = JSON.parse(sql('previous', everyInsert)) as Attempt[];
      after = JSON.parse(sql('postgres', everyInsert)) as Attempt[];
    }, 60_000);

    afterAll(stop);

    const created = (attempts: Attempt[]) =>
      attempts
        .filter((attempt) => attempt.created)
        .map(({ person, workspace }) => `${person} > ${workspace}`)
        .sort();
    const ownersAndLeadersOf = (names: string[]) =>
      names
        .flatMap((name) => [
          `${name} owner > ${name}`,
          `${name} leader > ${name}`,
        ])
        .sort();

    it('tries every person in every workspace', () => {
      const count = (Object.keys(people).length + 1) * workspaces.length;
      expect(before).toHaveLength(count);
      expect(after).toHaveLength(count);
    });

    it('let an owner or a leader create a team on any plan before', () => {
      expect(created(before)).toEqual(ownersAndLeadersOf(workspaces));
    });

    it('lets only an owner or a leader of a plan with teams create one', () => {
      expect(created(after)).toEqual(ownersAndLeadersOf(withTeams));
    });

    it.each(workspaces)(
      'leaves the teams a %s workspace already has to its owner and leader',
      (workspace) => {
        const use = (role: string) =>
          sql('postgres', useExistingTeams(`${workspace} ${role}`)).split('\n');
        expect(use('owner')).toEqual(['1', '1', '1']);
        expect(use('leader')).toEqual(['1', '1', '0']);
        expect(use('agent')).toEqual(['1', '0', '0']);
      }
    );
  }
);
