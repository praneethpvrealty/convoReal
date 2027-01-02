import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  alteredPolicyIn,
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestAlteredPolicy,
  latestFunction,
  list,
  quote,
  scratchPostgres,
} from './scratch-postgres';

const PREVIOUS = '20261005083357_workspace_write_read_only_rls.sql';

describe('[ACC-033] teams_delete, as written', () => {
  it('asks for a writable owner', () => {
    expect(latestAlteredPolicy('teams', 'teams_delete')).toMatch(
      /USING \(is_account_writer\(account_id, 'owner'\)\);$/
    );
  });
});

const PEOPLE = {
  owner: ['ours', 'org_manager', false],
  'read-only owner': ['ours', 'org_manager', true],
  'North leader': ['ours', 'org_leader', false],
  'other leader': ['ours', 'org_leader', false],
  coordinator: ['ours', 'org_coordinator', false],
  agent: ['ours', 'org_agent', false],
  viewer: ['ours', 'org_agent', true],
  'outside owner': ['theirs', 'org_manager', false],
  'outside leader': ['theirs', 'org_leader', false],
} as const;

const TEAMS = {
  North: ['ours', 'North leader'],
  South: ['ours', null],
  Outside: ['theirs', 'outside leader'],
} as const;

const SIGNED_OUT = 'nobody signed in';
const callers = [...Object.keys(PEOPLE), SIGNED_OUT];

const schema = () => `${AUTH_SCHEMA}
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY, name text, account_id uuid, org_role org_role_enum,
  is_read_only boolean NOT NULL
);
CREATE TABLE teams (id uuid PRIMARY KEY, name text, account_id uuid, leader_id uuid);
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, readOnly]) =>
    `${key(name)}, ${quote(name)}, ${key(account)}, '${role}', ${readOnly}`
)};
CREATE TABLE accounts (id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active');
INSERT INTO accounts (id) SELECT DISTINCT account_id FROM profiles WHERE account_id IS NOT NULL;
INSERT INTO teams VALUES ${list(
  TEAMS,
  (name, [account, leader]) =>
    `${key(name)}, ${quote(name)}, ${key(account)}, ${key(leader)}`
)};
GRANT SELECT, DELETE ON teams TO anon, authenticated;
${['is_account_member', 'is_account_writer'].map(latestFunction).join('\n')}
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
CREATE POLICY teams_select ON teams FOR SELECT USING (is_account_member(account_id));
CREATE POLICY teams_delete ON teams FOR DELETE USING (false);
`;

const deleteAll = (caller: string) => `
BEGIN;
SELECT set_config('request.jwt.claim.sub', ${caller === SIGNED_OUT ? "''" : `${key(caller)}::text`}, true) \\g /dev/null
SET LOCAL ROLE ${caller === SIGNED_OUT ? 'anon' : 'authenticated'};
DELETE FROM teams;
RESET ROLE;
SELECT COALESCE(json_agg(name), '[]') FROM teams;
ROLLBACK;`;

describe.skipIf(!canRunPostgres)(
  '[ACC-033] teams, deleted directly by signed-in people',
  () => {
    const { start, stop, sql } = scratchPostgres('team-delete');

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('previous', alteredPolicyIn(PREVIOUS, 'teams', 'teams_delete')!);
      sql('postgres', latestAlteredPolicy('teams', 'teams_delete'));
    }, 60_000);

    afterAll(stop);

    const deletedBy = (database: string, caller: string) => {
      const left = JSON.parse(sql(database, deleteAll(caller))) as string[];
      return Object.keys(TEAMS).filter((team) => !left.includes(team));
    };

    it('let a leader delete every team of the workspace before', () => {
      expect(deletedBy('previous', 'North leader')).toEqual(['North', 'South']);
      expect(deletedBy('previous', 'other leader')).toEqual(['North', 'South']);
    });

    it('lets an owner delete the teams of their own workspace', () => {
      expect(deletedBy('postgres', 'owner')).toEqual(['North', 'South']);
      expect(deletedBy('postgres', 'outside owner')).toEqual(['Outside']);
    });

    it.each(callers.filter((name) => !/^(outside )?owner$/.test(name)))(
      'refuses the %s',
      (caller) => {
        expect(deletedBy('postgres', caller)).toEqual([]);
      }
    );
  }
);
