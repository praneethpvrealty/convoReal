import { execFileSync } from 'node:child_process';
import {
  chownSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const PREVIOUS = '20261006035538_handoff_beta_invite_read_only.sql';
const GUARDED = /^\d{14}_handoff_only_visible_contacts\.sql$/;
const REFUSAL =
  'Leaders without a team can only hand off their own or unassigned contacts';
const GUARD = `    IF v_caller_team_id IS NULL
       AND v_contact_agent_id IS NOT NULL
       AND v_contact_agent_id <> v_caller_id THEN
      RAISE EXCEPTION '${REFUSAL}'
        USING ERRCODE = '42501';
    END IF;
`;

const migrations = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort(
    (a, b) =>
      Number(b.slice(0, b.indexOf('_'))) - Number(a.slice(0, a.indexOf('_')))
  );

function functionIn(file: string, name: string): string | null {
  const sql = readFileSync(join(DIR, file), 'utf8');
  const start = sql.search(
    new RegExp(`^CREATE OR REPLACE FUNCTION (public\\.)?${name}\\(`, 'm')
  );
  return start === -1
    ? null
    : sql.slice(start, sql.indexOf('\n$$;', start) + 4);
}

function latest<T>(find: (file: string) => T | null, what: string): T {
  for (const file of migrations) {
    const found = find(file);
    if (found) return found;
  }
  throw new Error(`${what} is not defined in any migration`);
}

const latestFunction = (name: string) =>
  latest((file) => functionIn(file, name), name);

const readPolicy = () =>
  latest(
    (file) =>
      readFileSync(join(DIR, file), 'utf8').match(
        /^ALTER POLICY contacts_select ON (?:public\.)?contacts\b[^;]*;/m
      )?.[0] ?? null,
    'contacts_select'
  );

describe('[ACC-028] handoff_contact, as written', () => {
  it('adds one check for a leader with no team and changes nothing else', () => {
    const file = migrations.find((name) => GUARDED.test(name))!;
    const body = functionIn(file, 'handoff_contact')!;
    expect(body.split(GUARD)).toHaveLength(2);
    expect(body.replace(GUARD, '')).toBe(
      functionIn(PREVIOUS, 'handoff_contact')
    );
  });
});

const PEOPLE = {
  owner: ['ours', 'org_manager', null],
  coordinator: ['ours', 'org_coordinator', null],
  leader: ['ours', 'org_leader', null],
  'other leader': ['ours', 'org_leader', null],
  agent: ['ours', 'org_agent', null],
  'other agent': ['ours', 'org_agent', null],
  viewer: ['ours', 'org_agent', null],
  'North leader': ['ours', 'org_leader', 'North'],
  'North agent': ['ours', 'org_agent', 'North'],
  'North agent 2': ['ours', 'org_agent', 'North'],
  'outside owner': ['theirs', 'org_manager', null],
  'outside leader': ['theirs', 'org_leader', null],
} as const;
type Person = keyof typeof PEOPLE;

const CONTACTS = {
  'unassigned contact': ['ours', null, null],
  "leader's contact": ['ours', 'leader', null],
  "other leader's contact": ['ours', 'other leader', null],
  "agent's contact": ['ours', 'agent', null],
  "North agent's contact": ['ours', 'North agent', 'North'],
  'North queue': ['ours', null, 'North'],
  "North agent's contact from before North": ['ours', 'North agent', null],
  "outside leader's contact": ['theirs', 'outside leader', null],
} as const;
type Contact = keyof typeof CONTACTS;

const SIGNED_OUT = 'nobody signed in';
const people = Object.keys(PEOPLE) as Person[];
const contacts = Object.keys(CONTACTS) as Contact[];
const ours = people.filter((name) => PEOPLE[name][0] === 'ours');
const noTeam = ours.filter((name) => PEOPLE[name][2] === null);
const north = ours.filter((name) => PEOPLE[name][2] === 'North');
const ourContacts = contacts.filter((name) => CONTACTS[name][0] === 'ours');

const quote = (value: string | null) =>
  value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`;
const key = (value: string | null) =>
  value === null ? 'NULL' : `md5(${quote(value)})::uuid`;
const list = <T extends readonly unknown[]>(
  rows: Record<string, T>,
  row: (name: string, value: T) => string
) =>
  Object.entries(rows)
    .map(([name, value]) => `(${row(name, value)})`)
    .join(',\n');

const schema = () => `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'coordinator', 'agent', 'viewer');
CREATE TYPE org_role_enum AS ENUM ('org_manager', 'org_leader', 'org_coordinator', 'org_agent');
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
CREATE TABLE teams (id uuid PRIMARY KEY, name text);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY, name text, account_id uuid, org_role org_role_enum,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  is_read_only boolean NOT NULL DEFAULT false
);
CREATE TABLE contacts (
  id uuid PRIMARY KEY, name text, account_id uuid,
  assigned_agent_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  assigned_team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  updated_at timestamptz
);
INSERT INTO teams VALUES (${key('North')}, 'North');
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, team]) =>
    `${key(name)}, ${quote(name)}, ${key(account)}, '${role}', ${key(team)}, ${name === 'viewer'}`
)};
INSERT INTO contacts VALUES ${list(
  CONTACTS,
  (name, [account, agent, team]) =>
    `${key(name)}, ${quote(name)}, ${key(account)}, ${key(agent)}, ${key(team)}`
)};
GRANT SELECT ON contacts, profiles TO anon, authenticated;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (false);
${['is_account_member', 'is_account_writer', 'member_account_ids']
  .map(latestFunction)
  .join('\n')}
${readPolicy()}
`;

const everyHandoff = `
CREATE TEMP TABLE attempt (
  caller text, contact text, target text, readable boolean, outcome text, readable_after boolean
);
GRANT ALL ON attempt TO anon, authenticated;
DO $$
DECLARE
  who record; what record; target record;
  readable boolean; readable_after boolean; outcome text;
BEGIN
  FOR who IN
    SELECT user_id, name FROM profiles UNION ALL SELECT NULL, '${SIGNED_OUT}'
  LOOP
    PERFORM set_config('request.jwt.claim.sub', COALESCE(who.user_id::text, ''), true);
    FOR what IN SELECT * FROM (VALUES ${list(CONTACTS, (name) => `${key(name)}, ${quote(name)}`)}) c(id, name) LOOP
      FOR target IN SELECT user_id, name FROM profiles LOOP
        EXECUTE 'SET LOCAL ROLE ' || CASE WHEN who.user_id IS NULL THEN 'anon' ELSE 'authenticated' END;
        readable := EXISTS (SELECT 1 FROM contacts WHERE id = what.id);
        readable_after := NULL;
        BEGIN
          PERFORM handoff_contact(what.id, target.user_id);
          outcome := 'handed off';
          readable_after := EXISTS (SELECT 1 FROM contacts WHERE id = what.id);
          RAISE EXCEPTION USING ERRCODE = 'ZZ001';
        EXCEPTION
          WHEN SQLSTATE 'ZZ001' THEN NULL;
          WHEN insufficient_privilege THEN outcome := SQLERRM;
        END;
        INSERT INTO attempt VALUES (who.name, what.name, target.name, readable, outcome, readable_after);
        RESET ROLE;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
SELECT json_agg(attempt) FROM attempt;
`;

interface Attempt {
  caller: string;
  contact: string;
  target: string;
  readable: boolean;
  outcome: string;
  readable_after: boolean | null;
}

const bin = [
  ...(process.env.PATH ?? '').split(':'),
  ...(existsSync('/usr/lib/postgresql')
    ? readdirSync('/usr/lib/postgresql')
        .sort((a, b) => Number(b) - Number(a))
        .map((version) => `/usr/lib/postgresql/${version}/bin`)
    : []),
].find((dir) => dir !== '' && existsSync(join(dir, 'initdb')));

const isRoot = process.getuid?.() === 0;
const serverUser = isRoot
  ? readFileSync('/etc/passwd', 'utf8').match(/^postgres:[^:]*:(\d+):(\d+):/m)
  : null;
const canRunPostgres = bin !== undefined && (!isRoot || serverUser !== null);

describe.skipIf(!canRunPostgres)(
  '[ACC-028] handoff_contact, called directly by signed-in people',
  () => {
    let dir = '';
    let started = false;
    let before: Attempt[] = [];
    let after: Attempt[] = [];

    const run = (command: string, args: string[], input = '') =>
      execFileSync(join(bin!, command), args, {
        input,
        cwd: dir,
        encoding: 'utf8',
        stdio: ['pipe', command === 'psql' ? 'pipe' : 'ignore', 'pipe'],
        ...(serverUser && {
          uid: Number(serverUser[1]),
          gid: Number(serverUser[2]),
        }),
      });

    const sql = (database: string, input: string) =>
      run(
        'psql',
        [
          '-XqAt',
          '-v',
          'ON_ERROR_STOP=1',
          '-h',
          dir,
          '-U',
          'postgres',
          database,
        ],
        input
      ).trim();

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'handoff-'));
      if (serverUser) {
        chownSync(dir, Number(serverUser[1]), Number(serverUser[2]));
      }
      const data = join(dir, 'data');
      run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-sync']);
      run('pg_ctl', [
        ...['-D', data, '-w', '-l', join(dir, 'log')],
        ...['-o', `-F -k ${dir} -c listen_addresses=''`, 'start'],
      ]);
      started = true;
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('previous', functionIn(PREVIOUS, 'handoff_contact')!);
      sql('postgres', latestFunction('handoff_contact'));
      before = JSON.parse(sql('previous', everyHandoff)) as Attempt[];
      after = JSON.parse(sql('postgres', everyHandoff)) as Attempt[];
    }, 60_000);

    afterAll(() => {
      if (started) {
        run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', 'stop']);
      }
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    const handedOff = (attempts: Attempt[]) =>
      attempts.filter((attempt) => attempt.outcome === 'handed off');
    const pairs = (caller: string) =>
      handedOff(after)
        .filter((attempt) => attempt.caller === caller)
        .map(({ contact, target }) => `${contact} > ${target}`)
        .sort();
    const every = (from: readonly Contact[], to: readonly Person[]) =>
      from
        .flatMap((contact) => to.map((target) => `${contact} > ${target}`))
        .sort();

    it('tries every caller, contact and target', () => {
      const count = (people.length + 1) * contacts.length * people.length;
      expect(before).toHaveLength(count);
      expect(after).toHaveLength(count);
    });

    it('never hands off a contact the caller cannot read', () => {
      expect(handedOff(after).filter(({ readable }) => !readable)).toEqual([]);
    });

    it('lets a leader with no team hand off their own and unassigned contacts', () => {
      expect(pairs('leader')).toEqual(
        every(['unassigned contact', "leader's contact"], noTeam)
      );
    });

    it.each([
      "other leader's contact",
      "agent's contact",
      "North agent's contact from before North",
    ])('refuses a leader with no team the %s', (contact) => {
      const attempts = after.filter(
        (attempt) =>
          attempt.caller === 'leader' &&
          attempt.contact === contact &&
          ours.includes(attempt.target as Person)
      );
      expect(attempts).toHaveLength(ours.length);
      for (const attempt of attempts) {
        expect(attempt).toMatchObject({ readable: false, outcome: REFUSAL });
      }
    });

    it('keeps a leader in a team to that team', () => {
      expect(pairs('North leader')).toEqual(
        every(["North agent's contact", 'North queue'], north)
      );
    });

    it('keeps an agent to their own contacts and their own team', () => {
      expect(pairs('agent')).toEqual(every(["agent's contact"], noTeam));
      expect(pairs('North agent')).toEqual(
        every(
          ["North agent's contact", "North agent's contact from before North"],
          north
        )
      );
      expect(pairs('other agent')).toEqual([]);
    });

    it('lets the owner and a coordinator hand any contact to anyone in the workspace', () => {
      expect(pairs('owner')).toEqual(every(ourContacts, ours));
      expect(pairs('coordinator')).toEqual(every(ourContacts, ours));
    });

    it('refuses a viewer, a signed-out caller and another workspace', () => {
      expect(pairs('viewer')).toEqual([]);
      expect(pairs(SIGNED_OUT)).toEqual([]);
      for (const { caller, contact, target } of handedOff(after)) {
        const workspace = PEOPLE[caller as Person][0];
        expect(CONTACTS[contact as Contact][0]).toBe(workspace);
        expect(PEOPLE[target as Person][0]).toBe(workspace);
      }
    });

    it('takes away only the handoffs of contacts the caller could not read', () => {
      const id = ({ caller, contact, target }: Attempt) =>
        `${caller}: ${contact} > ${target}`;
      const still = new Set(handedOff(after).map(id));
      const lost = handedOff(before).filter(
        (attempt) => !still.has(id(attempt))
      );
      expect(lost.length).toBeGreaterThan(0);
      expect(lost.filter(({ readable }) => readable)).toEqual([]);
      expect(lost.some(({ readable_after }) => readable_after === true)).toBe(
        true
      );
      expect(still.size).toBe(handedOff(before).length - lost.length);
    });

    it('does not open a team’s contacts to its leader when the team is deleted', () => {
      const takeAfterDelete = `
        BEGIN;
        DELETE FROM teams;
        SELECT set_config('request.jwt.claim.sub', ${key('North leader')}::text, true) \\g /dev/null
        SET LOCAL ROLE authenticated;
        DO $$ BEGIN
          PERFORM handoff_contact(${key("North agent's contact")}, ${key('North leader')});
        EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
        RESET ROLE;
        SELECT p.name FROM contacts c JOIN profiles p ON p.user_id = c.assigned_agent_id
        WHERE c.id = ${key("North agent's contact")};
        ROLLBACK;`;
      expect(sql('previous', takeAfterDelete)).toBe('North leader');
      expect(sql('postgres', takeAfterDelete)).toBe('North agent');
    });
  }
);
