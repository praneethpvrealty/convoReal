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

describe('[ACC-036] a departed member leaves their work to the owner, as written', () => {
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

const OWNED: Record<string, [table: string, user: Person, status: string]> = {
  "agent's flow": ['flows', 'agent', 'active'],
  "teammate's flow": ['flows', 'teammate', 'active'],
  "agent's automation": ['automations', 'agent', 'active'],
  'run in progress': ['flow_runs', 'agent', 'active'],
  'finished run': ['flow_runs', 'agent', 'completed'],
  'WhatsApp number': ['whatsapp_config', 'agent', 'connected'],
  "agent's portal listing": ['property_portal_listings', 'agent', 'posted'],
  "teammate's portal listing": [
    'property_portal_listings',
    'teammate',
    'posted',
  ],
  'flow by somebody who left': ['flows', 'left before', 'active'],
  'run by somebody who left': ['flow_runs', 'left before', 'active'],
  'automation by somebody who left': ['automations', 'left before', 'active'],
  'portal listing by somebody who left': [
    'property_portal_listings',
    'left before',
    'posted',
  ],
};

const EVENTS: Record<
  string,
  [creator: Person, assignee: Person, remindCreator: boolean]
> = {
  'their own': ['agent', 'agent', false],
  'their own, nobody named': ['agent', null, true],
  'created for a teammate': ['agent', 'teammate', true],
  'created for the owner': ['agent', 'owner', false],
  'given to them': ['teammate', 'agent', false],
  "a teammate's": ['teammate', 'teammate', false],
  'left behind earlier': ['left before', 'left before', false],
  'given to somebody who left': ['teammate', 'left before', false],
};

const TODOS: Record<string, [creator: Person, assignee: Person]> = {
  'their own': ['agent', 'agent'],
  'created for a teammate': ['agent', 'teammate'],
  'given to them': ['teammate', 'agent'],
  "a teammate's": ['teammate', null],
  'left behind earlier': ['left before', 'left before'],
};

const DEALS: Record<
  string,
  [creator: Person, assignee: Person, status: string]
> = {
  open: ['agent', 'agent', 'open'],
  lost: ['agent', null, 'lost'],
  won: ['agent', 'agent', 'won'],
  'given to them': ['teammate', 'agent', 'open'],
  "a teammate's": ['teammate', 'teammate', 'open'],
  'left behind earlier': ['left before', 'left before', 'open'],
  'won by somebody who left': ['left before', null, 'won'],
};

const OWNED_TABLES = [
  'whatsapp_config',
  'property_portal_listings',
  'flows',
  'automations',
  'flow_runs',
];

const insertOwned = (table: string) => {
  const rows = Object.fromEntries(
    Object.entries(OWNED).filter(([, [of]]) => of === table)
  );
  return `INSERT INTO ${table} VALUES ${list(
    rows,
    (title, [, user, status]) =>
      `${quote(title)}, ${key('ours')}, ${key(user)}, '${status}', '${EDITED}'`
  )};`;
};

const elsewhere = `${quote('in another workspace')}, ${key('theirs')}`;
const theirs = key('left before');

const schema = () => `
${AUTH_SCHEMA}CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, owner_user_id uuid
);
CREATE TABLE teams (id uuid PRIMARY KEY);
CREATE TABLE profiles (
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text, email text, account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  account_role account_role_enum, org_role org_role_enum,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  is_read_only boolean NOT NULL DEFAULT false
);
${OWNED_TABLES.map(
  (table) => `CREATE TABLE ${table} (
  title text, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid ${table === 'property_portal_listings' ? 'REFERENCES auth.users(id) ON DELETE SET NULL' : 'NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE'},
  status text NOT NULL, updated_at timestamptz
);`
).join('\n')}
CREATE TABLE appointments (
  title text, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  remind_creator boolean NOT NULL DEFAULT true, updated_at timestamptz
);
CREATE TABLE todos (
  title text, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE TABLE deals (
  title text, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_to uuid REFERENCES profiles(id) ON DELETE SET NULL,
  status text, updated_at timestamptz
);
INSERT INTO accounts VALUES
  (${key('ours')}, 'ours', ${key('owner')}),
  (${key('theirs')}, 'theirs', ${theirs});
INSERT INTO auth.users VALUES ${list(PEOPLE, (name) => key(name))};
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, orgRole]) =>
    `${key(`profile of ${name}`)}, ${key(name)}, ${quote(name)}, '', ${key(account)}, '${role}', '${orgRole}'`
)};
${OWNED_TABLES.map(insertOwned).join('\n')}
INSERT INTO appointments VALUES ${list(
  EVENTS,
  (title, [creator, assignee, remind]) =>
    `${quote(title)}, ${key('ours')}, ${key(creator)}, ${key(assignee)}, ${remind}, '${EDITED}'`
)}, (${elsewhere}, ${theirs}, ${theirs}, false, '${EDITED}');
INSERT INTO todos VALUES ${list(
  TODOS,
  (title, [creator, assignee]) =>
    `${quote(title)}, ${key('ours')}, ${key(creator)}, ${key(assignee)}`
)}, (${elsewhere}, ${theirs}, ${theirs});
INSERT INTO deals VALUES ${list(
  DEALS,
  (title, [creator, assignee, status]) =>
    `${quote(title)}, ${key('ours')}, ${key(creator)}, ${assignee ? key(`profile of ${assignee}`) : 'NULL'}, '${status}', '${EDITED}'`
)}, (${elsewhere}, ${theirs}, ${key('profile of left before')}, 'open', '${EDITED}');
${['update_updated_at_column', 'is_account_member', 'is_account_writer', 'remove_account_member'].map(latestFunction).join('\n')}
${['whatsapp_config', 'flows', 'automations', 'appointments', 'deals']
  .map(
    (table) => `CREATE TRIGGER set_updated_at BEFORE UPDATE ON ${table}
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();`
  )
  .join('\n')}
`;

const REMOVED = `
  SELECT set_config('request.jwt.claim.sub', ${key('owner')}::text, true) \\g /dev/null
  SET LOCAL ROLE authenticated;
  SELECT remove_account_member(${key('agent')}) \\g /dev/null
  RESET ROLE;`;

const MOVED = `
  UPDATE profiles SET account_id = ${key('theirs')}
  WHERE user_id = ${key('agent')};`;

const named = (column: string, by = 'user_id') =>
  `(SELECT full_name FROM profiles p WHERE p.${by} = t.${column})`;

describe.skipIf(!canRunPostgres)(
  '[ACC-036] a departed member leaves their work to the owner, in Postgres',
  () => {
    const { start, stop, sql } = scratchPostgres('departed-member');

    const rows = <T>(
      database: string,
      change: string,
      table: string,
      columns: string
    ) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
           ${change}
           SELECT COALESCE(json_object_agg(t.title, ${columns}), '{}') FROM ${table} t;
           ROLLBACK;`
        )
      ) as Record<string, T>;

    const owned = (database: string, change: string) =>
      Object.assign(
        {},
        ...OWNED_TABLES.map((table) =>
          rows<Person>(database, change, table, named('user_id'))
        )
      ) as Record<string, Person>;

    const events = (database: string, change: string) =>
      rows<[Person, Person, boolean]>(
        database,
        change,
        'appointments',
        `json_build_array(${named('user_id')}, ${named('assigned_to')}, t.remind_creator)`
      );

    const todos = (database: string, change: string) =>
      rows<[Person, Person]>(
        database,
        change,
        'todos',
        `json_build_array(${named('user_id')}, ${named('assigned_to')})`
      );

    const deals = (database: string, change: string) =>
      rows<[Person, Person]>(
        database,
        change,
        'deals',
        `json_build_array(${named('user_id')}, ${named('assigned_to', 'id')})`
      );

    const reminded = ([creator, assignee, remind]: [
      Person,
      Person,
      boolean,
    ]) => [
      ...(assignee && assignee !== creator ? [assignee] : []),
      ...(remind ? [creator] : []),
    ];

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('postgres', migration);
      sql('postgres', latestFunction('hand_over_departed_member'));
      sql('postgres', latestFunction(NAME));
    }, 60_000);

    afterAll(stop);

    const REPAIRED = {
      'flow by somebody who left': 'owner',
      'run by somebody who left': 'owner',
      'automation by somebody who left': 'owner',
      'portal listing by somebody who left': null,
    };

    it('repairs rows that already name somebody outside the account, and no others', () => {
      const before = Object.fromEntries(
        Object.entries(OWNED).map(([title, [, user]]) => [title, user])
      );
      expect(owned('previous', '')).toEqual(before);
      expect(owned('postgres', '')).toEqual({ ...before, ...REPAIRED });

      expect(events('postgres', '')).toEqual({
        ...EVENTS,
        'left behind earlier': ['owner', null, true],
        'given to somebody who left': ['teammate', null, true],
        'in another workspace': ['left before', 'left before', false],
      });
      expect(todos('postgres', '')).toEqual({
        ...TODOS,
        'left behind earlier': ['owner', null],
        'in another workspace': ['left before', 'left before'],
      });
      expect(deals('postgres', '')).toEqual({
        open: ['agent', 'agent'],
        lost: ['agent', null],
        won: ['agent', 'agent'],
        'given to them': ['teammate', 'agent'],
        "a teammate's": ['teammate', 'teammate'],
        'left behind earlier': ['owner', null],
        'won by somebody who left': ['left before', null],
        'in another workspace': ['left before', 'left before'],
      });
    });

    describe.each([
      ['is removed from the team', REMOVED],
      ['moves to another workspace', MOVED],
    ])('when an agent %s', (_how, leave) => {
      it('named them before this migration', () => {
        expect(owned('previous', leave)['WhatsApp number']).toBe('agent');
        expect(events('previous', leave)['their own']).toEqual(
          EVENTS['their own']
        );
      });

      it('hands their WhatsApp number, flows and automations over', () => {
        expect(owned('postgres', leave)).toEqual({
          ...REPAIRED,
          "agent's flow": 'owner',
          "teammate's flow": 'teammate',
          "agent's automation": 'owner',
          'run in progress': 'owner',
          'finished run': 'agent',
          'WhatsApp number': 'owner',
          "agent's portal listing": null,
          "teammate's portal listing": 'teammate',
        });
      });

      it('leaves every event with a member who is reminded of it', () => {
        const after = events('postgres', leave);
        expect(after).toMatchObject({
          'their own': ['owner', null, true],
          'their own, nobody named': ['owner', null, true],
          'created for a teammate': ['owner', 'teammate', false],
          'created for the owner': ['owner', 'owner', true],
          'given to them': ['teammate', null, true],
          "a teammate's": EVENTS["a teammate's"],
          'in another workspace': ['left before', 'left before', false],
        });
        expect(
          Object.fromEntries(
            Object.entries(after)
              .filter(
                ([title]) =>
                  !["a teammate's", 'in another workspace'].includes(title)
              )
              .map(([title, event]) => [title, reminded(event)])
          )
        ).toEqual({
          'their own': ['owner'],
          'their own, nobody named': ['owner'],
          'created for a teammate': ['teammate'],
          'created for the owner': ['owner'],
          'given to them': ['teammate'],
          'left behind earlier': ['owner'],
          'given to somebody who left': ['teammate'],
        });
      });

      it('passes their to-dos to the owner or to whoever created them', () => {
        expect(todos('postgres', leave)).toMatchObject({
          'their own': ['owner', null],
          'created for a teammate': ['owner', 'teammate'],
          'given to them': ['teammate', null],
          "a teammate's": ['teammate', null],
        });
      });

      it('unassigns their deals and keeps the credit for a won one', () => {
        expect(deals('postgres', leave)).toMatchObject({
          open: ['owner', null],
          lost: ['owner', null],
          won: ['agent', null],
          'given to them': ['teammate', null],
          "a teammate's": ['teammate', 'teammate'],
        });
      });

      it('does not date any of it as edited', () => {
        expect(
          sql(
            'postgres',
            `BEGIN;
             ${leave}
             ${[
               'whatsapp_config',
               'flows',
               'automations',
               'appointments',
               'deals',
             ]
               .map(
                 (table) =>
                   `SELECT count(*) FROM ${table} WHERE updated_at <> '${EDITED}';`
               )
               .join('\n')}
             ROLLBACK;`
          ).split('\n')
        ).toEqual(['0', '0', '0', '0', '0']);
      });
    });

    it('dates a row edited later in the same transaction', () => {
      expect(
        rows<boolean>(
          'postgres',
          `${REMOVED} UPDATE deals SET title = title WHERE title = 'open';`,
          'deals',
          `t.updated_at <> '${EDITED}'`
        )
      ).toMatchObject({ open: true, "a teammate's": false });
    });

    it('changes nothing for a member whose role or name changes', () => {
      const change = `UPDATE profiles
        SET account_id = account_id, account_role = 'admin', org_role = 'org_leader'
        WHERE user_id = ${key('agent')};`;
      expect(owned('postgres', change)).toEqual(owned('postgres', ''));
      expect(events('postgres', change)).toEqual(events('postgres', ''));
      expect(deals('postgres', change)).toEqual(deals('postgres', ''));
    });

    it('changes nothing in a workspace its owner moves away from', () => {
      expect(
        events(
          'postgres',
          `UPDATE profiles SET account_id = ${key('ours')} WHERE user_id = ${theirs};`
        )['in another workspace']
      ).toEqual(['left before', 'left before', false]);
    });

    it('does not stop a workspace being deleted with its members in it', () => {
      expect(
        sql(
          'postgres',
          `BEGIN;
           DELETE FROM accounts WHERE id = ${key('ours')};
           SELECT count(*) FROM appointments;
           ROLLBACK;`
        )
      ).toBe('1');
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
