import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SCHEMA,
  canRunPostgres,
  key,
  latestFunction,
  list,
  migrations,
  quote,
  readMigration,
  scratchPostgres,
} from './scratch-postgres';

const NAME = 'hand_over_departed_member_rows';
const migration = readMigration(
  migrations.find((file) => file.endsWith(`_${NAME}.sql`))!
);

const code = (sql: string) =>
  sql.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ');

describe('[ACC-037] a departed member leaves these rows to the owner, as written', () => {
  it('runs when a profile moves to another account', () => {
    expect(code(migration)).toContain(
      `CREATE OR REPLACE TRIGGER ${NAME} AFTER UPDATE OF account_id ON public.profiles FOR EACH ROW WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)`
    );
  });

  it('only touches rows of the account they left', () => {
    const body = code(latestFunction('hand_over_departed_member'));
    const updates = body.match(/\bUPDATE \w+ SET [^;]*;/g) ?? [];
    expect(updates.length).toBeGreaterThan(0);
    for (const update of updates) {
      expect(update).toContain('WHERE account_id = p_account_id AND ');
    }
  });

  it('cannot be called by a signed-in user', () => {
    for (const signature of [
      'hand_over_departed_member(UUID, UUID)',
      `${NAME}()`,
    ]) {
      expect(code(migration)).toContain(
        `REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`
      );
    }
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
});

const PEOPLE = {
  owner: ['ours', 'owner', 'org_manager'],
  agent: ['ours', 'agent', 'org_agent'],
  teammate: ['ours', 'agent', 'org_agent'],
  'left before': ['theirs', 'owner', 'org_manager'],
} as const;

type Person = keyof typeof PEOPLE | null;

const EDITED = '2026-01-01';

const TABLES = [
  'whatsapp_config',
  'property_portal_listings',
  'flows',
  'automations',
  'flow_runs',
];

const ROWS: Record<
  string,
  [table: string, account: 'ours' | 'theirs', user: Person, status: string]
> = {
  'WhatsApp number': ['whatsapp_config', 'ours', 'agent', 'connected'],
  "agent's flow": ['flows', 'ours', 'agent', 'active'],
  "teammate's flow": ['flows', 'ours', 'teammate', 'active'],
  "agent's automation": ['automations', 'ours', 'agent', 'active'],
  'run in progress': ['flow_runs', 'ours', 'agent', 'active'],
  'finished run': ['flow_runs', 'ours', 'agent', 'completed'],
  "agent's portal listing": [
    'property_portal_listings',
    'ours',
    'agent',
    'posted',
  ],
  "teammate's portal listing": [
    'property_portal_listings',
    'ours',
    'teammate',
    'posted',
  ],
  'flow left behind': ['flows', 'ours', 'left before', 'active'],
  'run left behind': ['flow_runs', 'ours', 'left before', 'active'],
  'finished run left behind': ['flow_runs', 'ours', 'left before', 'completed'],
  'automation left behind': ['automations', 'ours', 'left before', 'active'],
  'portal listing left behind': [
    'property_portal_listings',
    'ours',
    'left before',
    'posted',
  ],
  'flow in another workspace': ['flows', 'theirs', 'left before', 'active'],
};

const NAMED = Object.fromEntries(
  Object.entries(ROWS).map(([title, [, , user]]) => [title, user])
);

const REPAIRED = {
  ...NAMED,
  'flow left behind': 'owner',
  'run left behind': 'owner',
  'automation left behind': 'owner',
  'portal listing left behind': null,
};

const insertInto = (table: string) => {
  const rows = Object.fromEntries(
    Object.entries(ROWS).filter(([, [of]]) => of === table)
  );
  return `INSERT INTO ${table} VALUES ${list(
    rows,
    (title, [, account, user, status]) =>
      `${quote(title)}, ${key(account)}, ${key(user)}, '${status}', '${EDITED}'`
  )};`;
};

const DATED = ['whatsapp_config', 'flows', 'automations'];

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
${TABLES.map(
  (table) => `CREATE TABLE ${table} (
  title text, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid ${table === 'property_portal_listings' ? 'REFERENCES auth.users(id) ON DELETE SET NULL' : 'NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE'},
  status text NOT NULL, updated_at timestamptz
);`
).join('\n')}
INSERT INTO accounts VALUES
  (${key('ours')}, 'ours', ${key('owner')}),
  (${key('theirs')}, 'theirs', ${key('left before')});
INSERT INTO auth.users VALUES ${list(PEOPLE, (name) => key(name))};
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, orgRole]) =>
    `${key(name)}, ${quote(name)}, '', ${key(account)}, '${role}', '${orgRole}'`
)};
${TABLES.map(insertInto).join('\n')}
${['update_updated_at_column', 'is_account_member', 'is_account_writer', 'remove_account_member'].map(latestFunction).join('\n')}
${DATED.map(
  (table) => `CREATE TRIGGER set_updated_at BEFORE UPDATE ON ${table}
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();`
).join('\n')}
`;

const REMOVED = `
  SELECT set_config('request.jwt.claim.sub', ${key('owner')}::text, true) \\g /dev/null
  SET LOCAL ROLE authenticated;
  SELECT remove_account_member(${key('agent')}) \\g /dev/null
  RESET ROLE;`;

const MOVED = `
  UPDATE profiles SET account_id = ${key('theirs')}
  WHERE user_id = ${key('agent')};`;

describe.skipIf(!canRunPostgres)(
  '[ACC-037] a departed member leaves these rows to the owner, in Postgres',
  () => {
    const { start, stop, sql } = scratchPostgres('departed-member');

    const named = (database: string, change: string) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
           ${change}
           SELECT json_object_agg(r.title, p.full_name)
           FROM (${TABLES.map((table) => `SELECT title, user_id FROM ${table}`).join(' UNION ALL ')}) r
           LEFT JOIN profiles p ON p.user_id = r.user_id;
           ROLLBACK;`
        )
      ) as Record<string, Person>;

    const edited = (change: string) =>
      sql(
        'postgres',
        `BEGIN;
         ${change}
         SELECT title FROM (${DATED.map((table) => `SELECT title, updated_at FROM ${table}`).join(' UNION ALL ')}) r
         WHERE updated_at <> '${EDITED}';
         ROLLBACK;`
      );

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('postgres', migration);
      sql('postgres', latestFunction('hand_over_departed_member'));
      sql('postgres', latestFunction(NAME));
    }, 60_000);

    afterAll(stop);

    it('repairs rows that already name somebody outside the account, and no others', () => {
      expect(named('previous', '')).toEqual(NAMED);
      expect(named('postgres', '')).toEqual(REPAIRED);
      expect(edited('')).toBe('');
    });

    it.each([
      ['is removed from the team', REMOVED],
      ['moves to another workspace', MOVED],
    ])(
      'hands their rows over, and dates none of them as edited, when an agent %s',
      (_how, leave) => {
        expect(named('previous', leave)).toEqual(NAMED);
        expect(named('postgres', leave)).toEqual({
          ...REPAIRED,
          'WhatsApp number': 'owner',
          "agent's flow": 'owner',
          "agent's automation": 'owner',
          'run in progress': 'owner',
          "agent's portal listing": null,
        });
        expect(edited(leave)).toBe('');
      }
    );

    it('dates a row edited later in the same transaction', () => {
      expect(
        edited(
          `${REMOVED} UPDATE flows SET title = title WHERE title = 'agent''s flow';`
        )
      ).toBe("agent's flow");
    });

    it('changes nothing for a member whose role changes', () => {
      expect(
        named(
          'postgres',
          `UPDATE profiles
           SET account_id = account_id, account_role = 'admin',
             org_role = 'org_leader'
           WHERE user_id = ${key('agent')};`
        )
      ).toEqual(REPAIRED);
    });

    it('changes nothing in a workspace its owner moves away from', () => {
      expect(
        named(
          'postgres',
          `UPDATE profiles SET account_id = ${key('ours')}
           WHERE user_id = ${key('left before')};`
        )
      ).toEqual(REPAIRED);
    });

    it('does not stop a workspace being deleted with its members in it', () => {
      expect(
        named('postgres', `DELETE FROM accounts WHERE id = ${key('ours')};`)
      ).toEqual({ 'flow in another workspace': 'left before' });
    });

    it('cannot be called by a signed-in user', () => {
      expect(() =>
        sql(
          'postgres',
          `SET ROLE authenticated;
           SELECT hand_over_departed_member(${key('ours')}, ${key('agent')});`
        )
      ).toThrow(/permission denied/);
    });
  }
);
