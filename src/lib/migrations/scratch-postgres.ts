import { execFile, execFileSync } from 'node:child_process';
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

const DIR = join(process.cwd(), 'supabase/migrations');

export const migrations = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort(
    (a, b) =>
      Number(b.slice(0, b.indexOf('_'))) - Number(a.slice(0, a.indexOf('_')))
  );

export const readMigration = (file: string) =>
  readFileSync(join(DIR, file), 'utf8');

export function functionIn(file: string, name: string): string | null {
  const sql = readMigration(file);
  const start = sql.search(
    new RegExp(`^CREATE OR REPLACE FUNCTION (public\\.)?${name}\\(`, 'm')
  );
  return start === -1
    ? null
    : sql.slice(start, sql.indexOf('\n$$;', start) + 4);
}

export function alteredPolicyIn(
  file: string,
  table: string,
  name: string
): string | null {
  return (
    readMigration(file).match(
      new RegExp(
        `^ALTER POLICY ${name} ON (?:public\\.)?${table}\\b[^;]*;`,
        'm'
      )
    )?.[0] ?? null
  );
}

function latest(find: (file: string) => string | null, what: string): string {
  for (const file of migrations) {
    const found = find(file);
    if (found) return found;
  }
  throw new Error(`${what} is not defined in any migration`);
}

export const latestFunction = (name: string) =>
  latest((file) => functionIn(file, name), name);

export const latestAlteredPolicy = (table: string, name: string) =>
  latest((file) => alteredPolicyIn(file, table, name), name);

export const quote = (value: string | null) =>
  value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`;

export const key = (value: string | null) =>
  value === null ? 'NULL' : `md5(${quote(value)})::uuid`;

export const list = <T extends readonly unknown[]>(
  rows: Record<string, T>,
  row: (name: string, value: T) => string
) =>
  Object.entries(rows)
    .map(([name, value]) => `(${row(name, value)})`)
    .join(',\n');

export const AUTH_SCHEMA = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'coordinator', 'agent', 'viewer');
CREATE TYPE org_role_enum AS ENUM ('org_manager', 'org_leader', 'org_coordinator', 'org_agent');
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
`;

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

export const canRunPostgres =
  bin !== undefined && (!isRoot || serverUser !== null);

export function scratchPostgres(name: string) {
  let dir = '';
  let started = false;

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('PG'))
  ) as NodeJS.ProcessEnv;

  const asServerUser = () => ({
    cwd: dir,
    env,
    encoding: 'utf8' as const,
    ...(serverUser && {
      uid: Number(serverUser[1]),
      gid: Number(serverUser[2]),
    }),
  });

  const run = (command: string, args: string[], input = '') =>
    execFileSync(join(bin!, command), args, {
      ...asServerUser(),
      input,
      stdio: ['pipe', command === 'psql' ? 'pipe' : 'ignore', 'pipe'],
    });

  const psql = (database: string) => {
    if (!started) throw new Error('The scratch database is not running');
    return [
      ...['-XqAt', '-v', 'ON_ERROR_STOP=1'],
      ...['-h', dir, '-U', 'postgres', database],
    ];
  };

  return {
    start() {
      dir = mkdtempSync(join(tmpdir(), `${name}-`));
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
    },
    stop() {
      if (started) {
        run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', 'stop']);
        started = false;
      }
      if (dir) rmSync(dir, { recursive: true, force: true });
    },
    sql: (database: string, input: string) =>
      run('psql', psql(database), input).trim(),
    session: (database: string, input: string) =>
      new Promise<string>((resolve, reject) => {
        const { stdin } = execFile(
          join(bin!, 'psql'),
          psql(database),
          asServerUser(),
          (error, out) => (error ? reject(error) : resolve(out.trim()))
        );
        stdin!.end(input);
      }),
  };
}
