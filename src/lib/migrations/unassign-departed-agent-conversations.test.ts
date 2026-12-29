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
const NAME = 'unassign_departed_agent_conversations';

const migrations = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort(
    (a, b) =>
      Number(a.slice(0, a.indexOf('_'))) - Number(b.slice(0, b.indexOf('_')))
  )
  .map((name) => ({
    name,
    sql: readFileSync(join(DIR, name), 'utf8').replace(/^\s*--.*$/gm, ''),
  }));

function latest(pattern: RegExp): string {
  const found = migrations.flatMap(({ sql }) => sql.match(pattern) ?? []);
  if (!found.length) throw new Error(`no migration matches ${pattern}`);
  return found[found.length - 1];
}

const latestFunction = (name: string) =>
  latest(
    new RegExp(
      `^CREATE (?:OR REPLACE )?FUNCTION (?:public\\.)?${name}\\([\\s\\S]*?\\n\\$\\$[^;]*;`,
      'gm'
    )
  );
const latestTrigger = () =>
  latest(new RegExp(`^CREATE (?:OR REPLACE )?TRIGGER ${NAME}\\b[^;]*;`, 'gm'));
const latestPolicy = (name: string) =>
  latest(
    new RegExp(
      `^(?:CREATE|ALTER) POLICY ${name} ON (?:public\\.)?conversations\\b[^;]*;`,
      'gm'
    )
  )
    .replace(/^CREATE/, 'ALTER')
    .replace(/ FOR (?:SELECT|UPDATE)\b/, '');

const squash = (sql: string) => sql.replace(/\s+/g, ' ');

describe('[ACC-030] a departed agent leaves no conversation assigned, as written', () => {
  it('runs when a profile moves to another account and when it is deleted', () => {
    expect(squash(latestTrigger())).toContain(
      'AFTER UPDATE OF account_id OR DELETE ON public.profiles FOR EACH ROW'
    );
  });

  it('clears the agent in the account they left, and nothing else', () => {
    const body = squash(latestFunction(NAME));
    expect(body).toContain('SECURITY DEFINER SET search_path = public');
    expect(body.match(/\bUPDATE \w+ SET [^;]*;/g)).toEqual([
      'UPDATE conversations SET assigned_agent_id = NULL WHERE account_id = OLD.account_id AND assigned_agent_id = OLD.user_id;',
    ]);
  });

  it('is not taken off the profiles table by any migration', () => {
    const removes = new RegExp(
      `(?:DROP|DISABLE) (?:TRIGGER|FUNCTION) (?:IF EXISTS )?(?:public\\.)?${NAME}\\b`,
      'i'
    );
    expect(
      migrations.filter(({ sql }) => removes.test(sql)).map(({ name }) => name)
    ).toEqual([]);
  });

  it('relies on the profile being deleted with the login', () => {
    expect(
      latest(/^CREATE TABLE IF NOT EXISTS profiles \([\s\S]*?\n\);/gm)
    ).toContain(
      'user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE'
    );
  });
});

const PEOPLE = {
  owner: ['owner', 'org_manager', null],
  leader: ['admin', 'org_leader', null],
  'North leader': ['admin', 'org_leader', 'North'],
  agent: ['agent', 'org_agent', null],
  teammate: ['agent', 'org_agent', 'North'],
} as const;

const CONVERSATIONS = {
  open: ['open', 'agent', null],
  closed: ['closed', 'agent', null],
  'in North': ['open', 'agent', 'North'],
  "teammate's": ['open', 'teammate', 'North'],
  'already orphaned': ['open', 'somebody long gone', null],
} as const;

const key = (value: string | null) =>
  value === null ? 'NULL' : `md5('${value.replaceAll("'", "''")}')::uuid`;
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;

const schema = () => `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE auth_admin;
CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'coordinator', 'agent', 'viewer');
CREATE TYPE org_role_enum AS ENUM ('org_manager', 'org_leader', 'org_coordinator', 'org_agent');
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
ALTER TABLE auth.users OWNER TO auth_admin;
GRANT USAGE ON SCHEMA auth TO authenticated, auth_admin;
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
CREATE TABLE conversations (
  name text PRIMARY KEY, account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  status text, assigned_agent_id uuid,
  assigned_team_id uuid REFERENCES teams(id) ON DELETE SET NULL
);
INSERT INTO teams VALUES (${key('North')});
INSERT INTO accounts VALUES (${key('ours')}, 'ours', ${key('owner')});
INSERT INTO auth.users VALUES ${Object.keys(PEOPLE)
  .map((name) => `(${key(name)})`)
  .join(', ')};
INSERT INTO profiles VALUES ${Object.entries(PEOPLE)
  .map(
    ([name, [role, orgRole, team]]) =>
      `(${key(name)}, ${text(name)}, '', ${key('ours')}, '${role}', '${orgRole}', ${key(team)})`
  )
  .join(',\n')};
INSERT INTO conversations VALUES ${Object.entries(CONVERSATIONS)
  .map(
    ([name, [status, agent, team]]) =>
      `(${text(name)}, ${key('ours')}, '${status}', ${key(agent)}, ${key(team)})`
  )
  .join(',\n')};
GRANT SELECT ON profiles TO authenticated;
GRANT SELECT, UPDATE ON conversations TO authenticated;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
CREATE POLICY conversations_select ON conversations FOR SELECT USING (false);
CREATE POLICY conversations_update ON conversations FOR UPDATE USING (false);
${['is_account_member', 'is_account_writer', 'remove_account_member'].map(latestFunction).join('\n')}
${['conversations_select', 'conversations_update'].map(latestPolicy).join('\n')}
`;

const signIn = (name: string) =>
  `SELECT set_config('request.jwt.claim.sub', ${key(name)}::text, true) \\g /dev/null
   SET LOCAL ROLE authenticated;`;
const readable = (name: string) => `
  ${signIn(name)}
  SELECT json_agg(name ORDER BY name) FROM conversations;
  WITH saved AS (UPDATE conversations SET status = status RETURNING name)
  SELECT json_agg(name ORDER BY name) FROM saved;
  RESET ROLE;`;

const LEAVE = {
  'is removed from the team': `
    ${signIn('owner')}
    SELECT remove_account_member(${key('agent')}) \\g /dev/null
    RESET ROLE;`,
  'deletes their login': `
    SET LOCAL ROLE auth_admin;
    SET LOCAL search_path = auth;
    DELETE FROM users WHERE id = pg_catalog.${key('agent')};
    RESET search_path;
    RESET ROLE;`,
  'loses their profile before the login goes': `
    DELETE FROM profiles WHERE user_id = ${key('agent')};
    DELETE FROM auth.users WHERE id = ${key('agent')};`,
};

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
  '[ACC-030] a departed agent leaves no conversation assigned, in Postgres',
  () => {
    let dir = '';
    let started = false;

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
          ...['-XqAt', '-v', 'ON_ERROR_STOP=1'],
          ...['-h', dir, '-U', 'postgres', database],
        ],
        input
      ).trim();

    function outcome(database: string, change: string) {
      const [conversations, ...seen] = sql(
        database,
        `BEGIN;
         ${change}
         SELECT json_object_agg(c.name, json_build_array(
           CASE WHEN c.assigned_agent_id IS NULL THEN NULL
             ELSE COALESCE(p.full_name, 'not a member') END,
           c.assigned_team_id IS NOT NULL
         )) FROM conversations c
         LEFT JOIN profiles p
           ON p.user_id = c.assigned_agent_id AND p.account_id = c.account_id;
         ${readable('leader')}
         ${readable('North leader')}
         ROLLBACK;`
      )
        .split('\n')
        .map((line) => (line ? JSON.parse(line) : []));
      return {
        conversations: conversations as Record<
          string,
          [agent: string | null, hasTeam: boolean]
        >,
        leaderReads: seen[0] as string[],
        leaderUpdates: seen[1] as string[],
        northLeaderReads: seen[2] as string[],
        northLeaderUpdates: seen[3] as string[],
      };
    }

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'unassign-'));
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
      sql(
        'postgres',
        migrations.find(({ name }) => name.endsWith(`_${NAME}.sql`))!.sql
      );
      sql('postgres', `${latestFunction(NAME)}\n${latestTrigger()}`);
    }, 60_000);

    afterAll(() => {
      if (started) {
        run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', 'stop']);
      }
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    it('repairs a conversation that already names somebody outside the account', () => {
      expect(outcome('postgres', '').conversations).toEqual({
        open: ['agent', false],
        closed: ['agent', false],
        'in North': ['agent', true],
        "teammate's": ['teammate', true],
        'already orphaned': [null, false],
      });
    });

    describe.each(Object.entries(LEAVE))('when an agent %s', (_how, leave) => {
      it('unassigns their conversations and keeps the team and everyone else', () => {
        expect(outcome('postgres', leave).conversations).toEqual({
          open: [null, false],
          closed: [null, false],
          'in North': [null, true],
          "teammate's": ['teammate', true],
          'already orphaned': [null, false],
        });
      });

      it('lets a leader read and update them, except those of another team', () => {
        const after = outcome('postgres', leave);
        const unassigned = ['already orphaned', 'closed', 'open'];
        const all = [
          'already orphaned',
          'closed',
          'in North',
          'open',
          "teammate's",
        ];
        expect(after.leaderReads).toEqual(unassigned);
        expect(after.leaderUpdates).toEqual(unassigned);
        expect(after.northLeaderReads).toEqual(all);
        expect(after.northLeaderUpdates).toEqual(all);
      });

      it('left them hidden from a leader before', () => {
        const before = outcome('previous', leave);
        expect(before.conversations.open).toEqual(['not a member', false]);
        expect(before.leaderReads).toEqual([]);
      });
    });

    it('keeps the conversations of a member whose role, team or name changes', () => {
      expect(
        outcome(
          'postgres',
          `UPDATE profiles
           SET account_id = account_id, team_id = ${key('North')},
             account_role = 'admin', org_role = 'org_leader', full_name = 'agent'
           WHERE user_id = ${key('agent')};`
        ).conversations
      ).toMatchObject({
        open: ['agent', false],
        closed: ['agent', false],
        'in North': ['agent', true],
      });
    });

    it('does not stop a workspace being deleted with its members in it', () => {
      expect(
        sql(
          'postgres',
          `BEGIN;
           DELETE FROM accounts WHERE id = ${key('ours')};
           SELECT count(*) FROM conversations;
           ROLLBACK;`
        )
      ).toBe('0');
    });
  }
);
