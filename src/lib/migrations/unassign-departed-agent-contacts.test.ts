import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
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

const NAME = 'unassign_departed_agent_contacts';
const migration = readMigration(
  migrations.find((file) => file.endsWith(`_${NAME}.sql`))!
);

const code = (sql: string) =>
  sql.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ');

describe('[ACC-030] a departed agent leaves no contact assigned, as written', () => {
  it('runs when a profile moves to another account', () => {
    expect(code(migration)).toContain(
      `CREATE OR REPLACE TRIGGER ${NAME} AFTER UPDATE OF account_id ON public.profiles FOR EACH ROW WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)`
    );
  });

  it('clears the agent in the account they left, and nothing else', () => {
    const body = code(latestFunction(NAME));
    expect(body).toContain('SECURITY DEFINER SET search_path = public');
    expect(body.match(/\bUPDATE \w+ SET [^;]*;/g)).toEqual([
      'UPDATE contacts SET assigned_agent_id = NULL WHERE account_id = OLD.account_id AND assigned_agent_id = OLD.user_id;',
    ]);
  });

  it('is not taken off the profiles table by any migration', () => {
    const removes = new RegExp(
      `(?:DROP|DISABLE) (?:TRIGGER|FUNCTION) (?:IF EXISTS )?(?:public\\.)?${NAME}\\b`,
      'i'
    );
    expect(
      migrations.filter((file) => removes.test(code(readMigration(file))))
    ).toEqual([]);
  });

  it('leaves the deleted login to the foreign key', () => {
    expect(code(readMigration('082_org_hierarchy.sql'))).toMatch(
      /ALTER TABLE contacts ADD COLUMN IF NOT EXISTS assigned_agent_id UUID REFERENCES profiles\(user_id\) ON DELETE SET NULL/
    );
  });
});

const PEOPLE = {
  owner: ['ours', 'owner', 'org_manager', null],
  leader: ['ours', 'admin', 'org_leader', null],
  'North leader': ['ours', 'admin', 'org_leader', 'North'],
  agent: ['ours', 'agent', 'org_agent', null],
  teammate: ['ours', 'agent', 'org_agent', 'North'],
  'left before': ['theirs', 'owner', 'org_manager', null],
} as const;

const CONTACTS = {
  "agent's": ['ours', 'agent', null],
  "agent's in North": ['ours', 'agent', 'North'],
  "teammate's": ['ours', 'teammate', 'North'],
  'already orphaned': ['ours', 'left before', null],
  'in another workspace': ['theirs', 'left before', null],
} as const;

const schema = () => `
${AUTH_SCHEMA}CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, owner_user_id uuid,
  status text NOT NULL DEFAULT 'active'
);
CREATE TABLE teams (id uuid PRIMARY KEY);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text, email text, account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  account_role account_role_enum, org_role org_role_enum,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  is_read_only boolean NOT NULL DEFAULT false
);
CREATE TABLE contacts (
  name text PRIMARY KEY, account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  assigned_agent_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  assigned_team_id uuid REFERENCES teams(id) ON DELETE SET NULL
);
INSERT INTO teams VALUES (${key('North')});
INSERT INTO accounts VALUES
  (${key('ours')}, 'ours', ${key('owner')}),
  (${key('theirs')}, 'theirs', ${key('left before')});
INSERT INTO auth.users VALUES ${list(PEOPLE, (name) => key(name))};
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, orgRole, team]) =>
    `${key(name)}, ${quote(name)}, '', ${key(account)}, '${role}', '${orgRole}', ${key(team)}`
)};
INSERT INTO contacts VALUES ${list(
  CONTACTS,
  (name, [account, agent, team]) =>
    `${quote(name)}, ${key(account)}, ${key(agent)}, ${key(team)}`
)};
GRANT SELECT ON profiles TO authenticated;
GRANT SELECT, UPDATE ON contacts TO authenticated;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (false);
CREATE POLICY contacts_update ON contacts FOR UPDATE USING (false);
${[
  'is_account_member',
  'is_account_writer',
  'member_account_ids',
  'remove_account_member',
]
  .map(latestFunction)
  .join('\n')}
${['contacts_select', 'contacts_update']
  .map((name) => latestAlteredPolicy('contacts', name))
  .join('\n')}
`;

const signIn = (name: string) =>
  `SELECT set_config('request.jwt.claim.sub', ${key(name)}::text, true) \\g /dev/null
   SET LOCAL ROLE authenticated;`;

const REMOVED = `
  ${signIn('owner')}
  SELECT remove_account_member(${key('agent')}) \\g /dev/null
  RESET ROLE;`;

const LEAVE = {
  'is removed from the team': REMOVED,
  'moves to another workspace': `
    UPDATE profiles SET account_id = ${key('theirs')}
    WHERE user_id = ${key('agent')};`,
  'deletes their login': `
    DELETE FROM auth.users WHERE id = ${key('agent')};`,
};

describe.skipIf(!canRunPostgres)(
  '[ACC-030] a departed agent leaves no contact assigned, in Postgres',
  () => {
    const { start, stop, sql } = scratchPostgres('unassign-contacts');

    const held = (database: string, change: string) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
           ${change}
           SELECT json_object_agg(c.name, json_build_array(
             CASE WHEN c.assigned_agent_id IS NULL THEN NULL
               WHEN p.account_id IS DISTINCT FROM c.account_id THEN 'not a member'
               ELSE p.full_name END,
             c.assigned_team_id IS NOT NULL
           )) FROM contacts c
           LEFT JOIN profiles p ON p.user_id = c.assigned_agent_id;
           ROLLBACK;`
        )
      ) as Record<string, [agent: string | null, hasTeam: boolean]>;

    const visible = (database: string, change: string, person: string) => {
      const [reads, updates] = sql(
        database,
        `BEGIN;
         ${change}
         ${signIn(person)}
         SELECT COALESCE(json_agg(name ORDER BY name), '[]') FROM contacts;
         WITH saved AS (UPDATE contacts SET name = name RETURNING name)
         SELECT COALESCE(json_agg(name ORDER BY name), '[]') FROM saved;
         ROLLBACK;`
      )
        .split('\n')
        .map((line) => JSON.parse(line) as string[]);
      expect(updates).toEqual(reads);
      return reads;
    };

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('postgres', migration);
      sql('postgres', latestFunction(NAME));
    }, 60_000);

    afterAll(stop);

    it('repairs a contact that already names somebody outside the account', () => {
      expect(held('previous', '')['already orphaned']).toEqual([
        'not a member',
        false,
      ]);
      expect(held('postgres', '')).toEqual({
        "agent's": ['agent', false],
        "agent's in North": ['agent', true],
        "teammate's": ['teammate', true],
        'already orphaned': [null, false],
        'in another workspace': ['left before', false],
      });
    });

    describe.each(Object.entries(LEAVE))('when an agent %s', (_how, leave) => {
      it('unassigns their contacts and keeps the team and everyone else', () => {
        expect(held('postgres', leave)).toEqual({
          "agent's": [null, false],
          "agent's in North": [null, true],
          "teammate's": ['teammate', true],
          'already orphaned': [null, false],
          'in another workspace': ['left before', false],
        });
      });

      it('lets a leader read and update them, except those of another team', () => {
        expect(visible('postgres', leave, 'leader')).toEqual([
          "agent's",
          'already orphaned',
        ]);
        expect(visible('postgres', leave, 'North leader')).toEqual([
          "agent's",
          "agent's in North",
          'already orphaned',
          "teammate's",
        ]);
      });
    });

    it('left them hidden from a leader after a removal before', () => {
      expect(held('previous', REMOVED)["agent's"]).toEqual([
        'not a member',
        false,
      ]);
      expect(visible('previous', REMOVED, 'leader')).toEqual([]);
    });

    it('keeps the contacts of a member whose role, team or name changes', () => {
      expect(
        held(
          'postgres',
          `UPDATE profiles
           SET account_id = account_id, team_id = ${key('North')},
             account_role = 'admin', org_role = 'org_leader', full_name = 'agent'
           WHERE user_id = ${key('agent')};`
        )
      ).toMatchObject({
        "agent's": ['agent', false],
        "agent's in North": ['agent', true],
      });
    });

    it('does not stop a workspace being deleted with its members in it', () => {
      expect(
        sql(
          'postgres',
          `BEGIN;
           DELETE FROM accounts WHERE id = ${key('ours')};
           SELECT count(*) FROM contacts;
           ROLLBACK;`
        )
      ).toBe('1');
    });
  }
);
