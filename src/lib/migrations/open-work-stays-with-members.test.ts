import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { reminderMemberIds } from '../calendar/reminder-members';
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

const RULE = 'keep_open_work_with_members';
const LEAVING = 'hand_over_departed_member_work';
const migration = readMigration(
  migrations.find((file) => file.endsWith('_open_work_stays_with_members.sql'))!
);

const code = (sql: string) =>
  sql.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ');

describe('[ACC-036] open work stays with members, as written', () => {
  it.each([
    [
      'todos',
      'user_id, assigned_to, completed ON public.todos FOR EACH ROW WHEN (NOT NEW.completed)',
    ],
    [
      'appointments',
      "user_id, assigned_to, remind_creator, status ON public.appointments FOR EACH ROW WHEN (NEW.status = 'scheduled')",
    ],
    [
      'deals',
      "user_id, assigned_to, status ON public.deals FOR EACH ROW WHEN (COALESCE(NEW.status, 'open') NOT IN ('won', 'lost'))",
    ],
  ])('settles who holds an open row on every write to %s', (_table, when) => {
    expect(code(migration)).toContain(
      `CREATE OR REPLACE TRIGGER ${RULE} BEFORE INSERT OR UPDATE OF ${when} EXECUTE FUNCTION public.${RULE}();`
    );
  });

  it('runs when a profile moves to another account', () => {
    expect(code(migration)).toContain(
      `CREATE OR REPLACE TRIGGER ${LEAVING} AFTER UPDATE OF account_id ON public.profiles FOR EACH ROW WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)`
    );
  });

  it('never changes who created a row', () => {
    for (const name of [RULE, LEAVING]) {
      const body = code(latestFunction(name));
      expect(body).toContain('SECURITY DEFINER SET search_path = public');
      expect(body).not.toMatch(/SET user_id|NEW\.user_id :=/);
    }
  });

  it('is not taken off the tables by any migration', () => {
    const removes = new RegExp(
      `(?:DROP|DISABLE) (?:TRIGGER|FUNCTION) (?:IF EXISTS )?(?:public\\.)?(?:${RULE}|${LEAVING})\\b`,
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

type Person = keyof typeof PEOPLE;

const ROWS: Record<
  string,
  readonly [
    account: 'ours' | 'theirs',
    creator: Person,
    assignee: Person | null,
    open: boolean,
  ]
> = {
  'their own': ['ours', 'agent', 'agent', true],
  'their own, unassigned': ['ours', 'agent', null, true],
  'given to them': ['ours', 'teammate', 'agent', true],
  'given to them by someone who left': ['ours', 'left before', 'agent', true],
  'given by them': ['ours', 'agent', 'teammate', true],
  'their own, finished': ['ours', 'agent', 'agent', false],
  'given to them, finished': ['ours', 'teammate', 'agent', false],
  "a teammate's": ['ours', 'teammate', 'teammate', true],
  'already orphaned': ['ours', 'left before', 'left before', true],
  'in another workspace': ['theirs', 'left before', 'left before', true],
};

const profile = (person: string | null) =>
  key(person === null ? null : `profile of ${person}`);

const TABLES = {
  todos: {
    columns: 'assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL',
    assignee: key,
    joinOn: 'p.user_id',
    state: 'completed',
    states: 'boolean NOT NULL DEFAULT false',
    open: 'false',
    finished: 'true',
  },
  appointments: {
    columns: `assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      remind_creator boolean NOT NULL DEFAULT true`,
    assignee: key,
    joinOn: 'p.user_id',
    state: 'status',
    states: "text NOT NULL DEFAULT 'scheduled'",
    open: "'scheduled'",
    finished: "'completed'",
  },
  deals: {
    columns: 'assigned_to uuid REFERENCES profiles(id) ON DELETE SET NULL',
    assignee: profile,
    joinOn: 'p.id',
    state: 'status',
    states: "text DEFAULT 'open'",
    open: "'open'",
    finished: "'won'",
  },
} as const;

type Table = keyof typeof TABLES;

const tables = Object.keys(TABLES) as Table[];

const createTable = (table: Table) => {
  const { columns, assignee, state, states, open, finished } = TABLES[table];
  return `
CREATE TABLE ${table} (
  title text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ${columns}, ${state} ${states}, updated_at timestamptz DEFAULT '2026-01-01'
);
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ${table}
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
INSERT INTO ${table} (title, account_id, user_id, assigned_to, ${state})
VALUES ${list(
    ROWS,
    (title, [account, creator, held, isOpen]) =>
      `${quote(title)}, ${key(account)}, ${key(creator)}, ${assignee(held)}, ${isOpen ? open : finished}`
  )};
GRANT SELECT, INSERT, UPDATE ON ${table} TO authenticated;`;
};

const schema = () => `
${AUTH_SCHEMA}CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, owner_user_id uuid,
  status text NOT NULL DEFAULT 'active'
);
CREATE TABLE profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text, email text,
  account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  account_role account_role_enum, org_role org_role_enum, team_id uuid,
  is_read_only boolean NOT NULL DEFAULT false
);
INSERT INTO accounts VALUES
  (${key('ours')}, 'ours', ${key('owner')}),
  (${key('theirs')}, 'theirs', ${key('left before')});
INSERT INTO auth.users VALUES ${list(PEOPLE, (name) => key(name))};
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, orgRole]) =>
    `${profile(name)}, ${key(name)}, ${quote(name)}, '', ${key(account)}, '${role}', '${orgRole}'`
)};
${[
  'is_account_member',
  'is_account_writer',
  'remove_account_member',
  'update_updated_at_column',
]
  .map(latestFunction)
  .join('\n')}
${tables.map(createTable).join('\n')}
`;

const signIn = (name: string) =>
  `SELECT set_config('request.jwt.claim.sub', ${key(name)}::text, true) \\g /dev/null
   SET LOCAL ROLE authenticated;`;

const REMOVED = `
  ${signIn('owner')}
  SELECT remove_account_member(${key('agent')}) \\g /dev/null
  RESET ROLE;`;

const handedOver = tables
  .map(
    (table) =>
      `UPDATE ${table} SET user_id = ${key('owner')} WHERE user_id = ${key('agent')};`
  )
  .join('\n');

const LEAVE = {
  'is removed from the team': REMOVED,
  'moves to another workspace': `
    UPDATE profiles SET account_id = ${key('theirs')}
    WHERE user_id = ${key('agent')};`,
};

type Row = [assignee: string | null, holder: string, moved: boolean];

describe.skipIf(!canRunPostgres)(
  '[ACC-036] open work stays with members, in Postgres',
  () => {
    const { start, stop, sql, session } = scratchPostgres('open-work');

    const held = (database: string, table: Table, change: string) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
           ${change}
           SELECT json_object_agg(t.title, json_build_array(
             p.full_name, COALESCE(p.full_name, c.full_name),
             t.updated_at <> '2026-01-01'
           )) FROM ${table} t
           JOIN profiles c ON c.user_id = t.user_id
           LEFT JOIN profiles p ON ${TABLES[table].joinOn} = t.assigned_to;
           ROLLBACK;`
        )
      ) as Record<string, Row>;

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('postgres', migration);
      sql('postgres', [RULE, LEAVING].map(latestFunction).join('\n'));
    }, 60_000);

    afterAll(stop);

    describe.each(tables)('%s', (table) => {
      const { assignee, state, open, finished } = TABLES[table];

      it('repairs an open row that already names somebody outside the account', () => {
        expect(held('previous', table, '')['already orphaned'][1]).toBe(
          'left before'
        );
        const now = held('postgres', table, '');
        expect(now['already orphaned']).toEqual(['owner', 'owner', false]);
        expect(now['given to them by someone who left'][1]).toBe('agent');
        expect(now['in another workspace'][1]).toBe('left before');
      });

      it.each(Object.entries(LEAVE))(
        'passes on the open work of an agent who %s and nothing else',
        (_how, leave) => {
          expect(held('postgres', table, leave)).toEqual({
            'their own': ['owner', 'owner', false],
            'their own, unassigned': ['owner', 'owner', false],
            'given to them': [null, 'teammate', false],
            'given to them by someone who left': ['owner', 'owner', false],
            'given by them': ['teammate', 'teammate', false],
            'their own, finished': ['agent', 'agent', false],
            'given to them, finished': ['agent', 'agent', false],
            "a teammate's": ['teammate', 'teammate', false],
            'already orphaned': ['owner', 'owner', false],
            'in another workspace': ['left before', 'left before', false],
          });
        }
      );

      it('left it with them after a removal before', () => {
        const before = held('previous', table, REMOVED);
        expect(before['their own'][1]).toBe('agent');
        expect(before['their own, unassigned'][1]).toBe('agent');
        expect(before['given to them'][1]).toBe('agent');
      });

      it('holds when the login is deleted after its rows are handed over', () => {
        expect(
          held(
            'postgres',
            table,
            `${handedOver}
             DELETE FROM auth.users WHERE id = ${key('agent')};`
          )
        ).toMatchObject({
          'their own': [null, 'owner', true],
          'given to them': [null, 'teammate', true],
          'given to them by someone who left': ['owner', 'owner', true],
          'given by them': ['teammate', 'teammate', true],
        });
      });

      it('gives a new row for somebody who has left to a member', () => {
        const add = (title: string, creator: Person, who: Person | null) =>
          `INSERT INTO ${table} (title, account_id, user_id, assigned_to)
           VALUES (${quote(title)}, ${key('ours')}, ${key(creator)}, ${assignee(who)});`;
        expect(
          held(
            'postgres',
            table,
            `${REMOVED}
             ${add('filed as them', 'agent', null)}
             ${add('filed as and for them', 'agent', 'agent')}
             ${signIn('teammate')}
             ${add('filed for them', 'teammate', 'agent')}
             ${add('filed for a member', 'teammate', 'owner')}
             ${add('filed for nobody', 'teammate', null)}
             RESET ROLE;`
          )
        ).toMatchObject({
          'filed as them': ['owner', 'owner', false],
          'filed as and for them': ['owner', 'owner', false],
          'filed for them': [null, 'teammate', false],
          'filed for a member': ['owner', 'owner', false],
          'filed for nobody': [null, 'teammate', false],
        });
      });

      it('passes on a finished row when it is reopened, and keeps the name on one that is closed', () => {
        const set = (title: string, value: string) =>
          `UPDATE ${table} SET ${state} = ${value} WHERE title = ${quote(title)};`;
        expect(
          held(
            'postgres',
            table,
            `${set('their own', finished)}
             ${REMOVED}
             ${set('their own, finished', open)}
             ${set('given to them, finished', open)}`
          )
        ).toMatchObject({
          'their own': ['agent', 'agent', true],
          'their own, finished': ['owner', 'owner', true],
          'given to them, finished': [null, 'teammate', true],
        });
      });

      it('does not give a row back to them when an old form is saved', () => {
        expect(
          held(
            'postgres',
            table,
            `${REMOVED}
             ${signIn('teammate')}
             UPDATE ${table} SET assigned_to = ${assignee('agent')}
             WHERE title = ${quote("a teammate's")};
             RESET ROLE;`
          )["a teammate's"].slice(0, 2)
        ).toEqual([null, 'teammate']);
      });

      it('keeps the work of a member whose role, team or name changes', () => {
        expect(
          held(
            'postgres',
            table,
            `UPDATE profiles
             SET account_id = account_id, team_id = ${key('North')},
               account_role = 'admin', org_role = 'org_leader'
             WHERE user_id = ${key('agent')};`
          )
        ).toMatchObject({
          'their own': ['agent', 'agent', false],
          'their own, unassigned': [null, 'agent', false],
          'given to them': ['agent', 'agent', false],
        });
      });
    });

    it.each([
      ['a row is saved while they are being removed', true],
      ['they are removed while a row is being saved', false],
    ])('leaves nothing with them when %s', async (_order, removalFirst) => {
      const database = `race_${removalFirst}`;
      sql('postgres', `CREATE DATABASE ${database} TEMPLATE postgres;`);

      const save = tables.map(
        (table) =>
          `INSERT INTO ${table} (title, account_id, user_id, assigned_to)
           VALUES ('at the same moment', ${key('ours')}, ${key('teammate')}, ${TABLES[table].assignee('agent')});`
      );
      const [first, then] = removalFirst
        ? [REMOVED, save]
        : [save.join('\n'), [REMOVED]];

      const holding = session(
        database,
        `BEGIN; ${first} SELECT pg_sleep(0.5) \\g /dev/null
         COMMIT;`
      );
      await vi.waitUntil(
        () =>
          sql(
            'postgres',
            `SELECT count(*) FROM pg_stat_activity
             WHERE datname = '${database}' AND wait_event = 'PgSleep';`
          ) === '1',
        { timeout: 5_000, interval: 20 }
      );
      await Promise.all([
        holding,
        ...then.map((change) => session(database, `BEGIN; ${change} COMMIT;`)),
      ]);

      for (const table of tables) {
        expect(
          held(database, table, '')['at the same moment'].slice(0, 2)
        ).toEqual([null, 'teammate']);
      }
    });

    it('stops reminding a creator who has left about an open appointment', () => {
      const reminded = (change: string) =>
        sql(
          'postgres',
          `BEGIN;
           ${change}
           SELECT string_agg(title, '; ' ORDER BY title) FROM appointments
           WHERE user_id = ${key('agent')} AND remind_creator;
           ROLLBACK;`
        );
      expect(reminded('')).toBe(
        'given by them; their own; their own, finished; their own, unassigned'
      );
      expect(reminded(REMOVED)).toBe('their own, finished');
      expect(
        reminded(
          `${REMOVED}
           UPDATE appointments SET remind_creator = true
           WHERE title = 'given by them';`
        )
      ).toBe('their own, finished');
    });

    describe('an appointment whose creator turned their own reminder off', () => {
      const booked = (creator: Person, assignee: Person | null) =>
        `INSERT INTO appointments
           (title, account_id, user_id, assigned_to, remind_creator)
         VALUES ('quiet', ${key('ours')}, ${key(creator)}, ${key(assignee)}, false);`;

      const reminded = (change: string) =>
        JSON.parse(
          sql(
            'postgres',
            `BEGIN;
             ${change}
             SELECT row_to_json(t) FROM (
               SELECT user_id, assigned_to, remind_creator
               FROM appointments WHERE title = 'quiet'
             ) t;
             ROLLBACK;`
          ),
          (field, value) =>
            field === 'user_id' || field === 'assigned_to'
              ? (names[value] ?? null)
              : value
        );
      const remindedNames = (change: string) =>
        reminderMemberIds(reminded(change));

      let names: Record<string, string>;
      beforeAll(() => {
        names = JSON.parse(
          sql(
            'postgres',
            'SELECT json_object_agg(user_id, full_name) FROM profiles;'
          )
        );
      });

      it.each(Object.entries(LEAVE))(
        'reminds the creator once the assignee %s',
        (_how, leave) => {
          const before = booked('teammate', 'agent');
          expect(remindedNames(before)).toEqual(['agent']);
          expect(remindedNames(before + leave)).toEqual(['teammate']);
        }
      );

      it('reminds the creator once the login of the assignee is deleted', () => {
        expect(
          remindedNames(
            `${booked('teammate', 'agent')}
             ${handedOver}
             DELETE FROM auth.users WHERE id = ${key('agent')};`
          )
        ).toEqual(['teammate']);
      });

      it('reminds the owner when the person who left had booked it too', () => {
        expect(remindedNames(booked('agent', 'agent') + REMOVED)).toEqual([
          'owner',
        ]);
        expect(
          remindedNames(
            `${booked('agent', 'agent')}
             ${handedOver}
             DELETE FROM auth.users WHERE id = ${key('agent')};`
          )
        ).toEqual(['owner']);
      });

      it('reminds the owner of an unassigned one whose creator leaves', () => {
        const before = booked('agent', null);
        expect(remindedNames(before)).toEqual([]);
        expect(remindedNames(before + REMOVED)).toEqual(['owner']);
        expect(
          remindedNames(
            `${before}
             ${handedOver}
             DELETE FROM auth.users WHERE id = ${key('agent')};`
          )
        ).toEqual(['owner']);
      });

      it('leaves it with the assignee when only the creator leaves', () => {
        expect(
          remindedNames(
            `${booked('agent', 'teammate')}
             ${handedOver}
             DELETE FROM auth.users WHERE id = ${key('agent')};`
          )
        ).toEqual(['teammate']);
      });

      it('reminds the creator when it is booked for somebody who has left', () => {
        expect(remindedNames(REMOVED + booked('teammate', 'agent'))).toEqual([
          'teammate',
        ]);
      });

      it('keeps the reminder off when nobody has left', () => {
        const unassign = `UPDATE appointments SET assigned_to = NULL
          WHERE title = 'quiet';`;
        expect(remindedNames(booked('teammate', null))).toEqual([]);
        expect(remindedNames(booked('teammate', null) + REMOVED)).toEqual([]);
        expect(remindedNames(booked('teammate', 'agent') + unassign)).toEqual(
          []
        );
        expect(remindedNames(booked('teammate', 'owner') + REMOVED)).toEqual([
          'owner',
        ]);
      });

      it('lets the creator turn it off again', () => {
        expect(
          remindedNames(
            `${booked('teammate', 'agent')}
             ${REMOVED}
             UPDATE appointments SET remind_creator = false
             WHERE title = 'quiet';`
          )
        ).toEqual([]);
      });
    });

    it('leaves updated_at working for the rest of the transaction', () => {
      expect(
        held(
          'postgres',
          'deals',
          `${REMOVED}
           UPDATE deals SET title = title WHERE title = 'their own';`
        )['their own']
      ).toEqual(['owner', 'owner', true]);
    });

    it('does not stop a workspace being deleted, with its members in it or moved out', () => {
      for (const first of ['', REMOVED]) {
        expect(
          sql(
            'postgres',
            `BEGIN;
             ${first}
             DELETE FROM accounts WHERE id = ${key('ours')};
             SELECT (SELECT count(*) FROM todos),
               (SELECT count(*) FROM appointments), (SELECT count(*) FROM deals);
             ROLLBACK;`
          )
        ).toBe('1|1|1');
      }
    });
  }
);
