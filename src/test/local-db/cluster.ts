import { execFile, execFileSync } from 'node:child_process';
import {
  chownSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

/**
 * A private PostgreSQL server for one test run. It lives in its own new
 * temporary folder, opens no network port, never sees this process's
 * environment (so no project URL or key can reach it) and is deleted
 * afterwards. Any other PostgreSQL server on the machine is left alone.
 */

const PREFIX = 'convoreal-testdb-';
const DATABASE = 'local_db_test';
const REPO = join(import.meta.dirname, '../../..');
const MIGRATIONS = join(REPO, 'supabase/migrations');

/** Migrations that cannot run here, and why. Anything else must apply. */
export const SKIPPED_MIGRATIONS: Record<string, string> = {
  '080_add_subscription_limit_overrides.sql':
    'edits one named production workspace',
  '109_copilot_qa_cache.sql': 'needs the pgvector extension',
  '236_copilot_unmet_requests.sql': 'builds on 109',
  '238_copilot_demand_audience.sql': 'builds on 109',
  '244_support_tickets.sql': 'builds on 109',
  '20261006033422_internal_definer_functions_service_role_only.sql':
    'names a function from 109',
};

const cleanEnv = {
  NODE_ENV: 'test' as const,
  PATH: '/usr/sbin:/usr/bin:/sbin:/bin',
  LC_ALL: 'C.UTF-8',
};

export interface LocalDatabase {
  socketDir: string;
  stop: () => void;
}

function serverPrograms(): string {
  const root = '/usr/lib/postgresql';
  const versions = existsSync(root) ? readdirSync(root) : [];
  const found = versions
    .sort((a, b) => Number(b) - Number(a))
    .map((version) => join(root, version, 'bin'))
    .find((bin) => existsSync(join(bin, 'initdb')));
  if (!found) {
    throw new Error('The local database tests need PostgreSQL installed.');
  }
  return found;
}

function psqlArgs(socketDir: string, database: string) {
  return [
    ...['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'],
    ...['-v', 'VERBOSITY=verbose'],
    ...['-h', socketDir, '-U', 'postgres', '-d', database],
  ];
}

export function runSqlSync(
  socketDir: string,
  sql: string,
  database = DATABASE
): string {
  return execFileSync(
    'psql',
    [...psqlArgs(socketDir, database), '--single-transaction'],
    { env: cleanEnv, input: sql, stdio: 'pipe' }
  )
    .toString()
    .trim();
}

export class SqlError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/** Runs SQL on its own connection, so parallel calls truly overlap. */
export function runSql(socketDir: string, sql: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'psql',
      psqlArgs(socketDir, DATABASE),
      { env: cleanEnv, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout.trim());
        const match = /(?:ERROR|FATAL):\s+(\w{5}): (.*)/.exec(stderr);
        reject(new SqlError(match?.[1] ?? 'XX000', match?.[2] ?? stderr));
      }
    );
    child.stdin!.end(sql);
  });
}

function assertIsolated(socketDir: string) {
  const [dataDir, addresses, overSocket, databases] = runSqlSync(
    socketDir,
    `SELECT current_setting('data_directory');
     SELECT '[' || current_setting('listen_addresses') || ']';
     SELECT inet_server_addr() IS NULL;
     SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database;`,
    'postgres'
  ).split('\n');
  if (
    dataDir !== join(socketDir, 'data') ||
    addresses !== '[]' ||
    overSocket !== 't' ||
    databases !== 'postgres,template0,template1'
  ) {
    throw new Error('The test database is not isolated. Refusing to use it.');
  }
}

export function startLocalDatabase(): LocalDatabase {
  const bin = serverPrograms();
  const dir = mkdtempSync(join(realpathSync(tmpdir()), PREFIX));
  const data = join(dir, 'data');
  // PostgreSQL refuses to run as root, and only root can drop the network.
  const asRoot = process.getuid?.() === 0;
  if (asRoot) {
    const id = (flag: string) =>
      Number(execFileSync('id', [flag, 'postgres'], { env: cleanEnv }));
    chownSync(dir, id('-u'), id('-g'));
  }
  const server = (program: string, args: string[], noNetwork = false) => {
    const command = [
      ...(asRoot && noNetwork ? ['unshare', '-n'] : []),
      ...(asRoot ? ['runuser', '-u', 'postgres', '--'] : []),
      join(bin, program),
      ...args,
    ];
    // Output is ignored: a started server would otherwise hold the pipe open.
    execFileSync(command[0], command.slice(1), {
      env: cleanEnv,
      stdio: 'ignore',
      cwd: '/',
    });
  };

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    process.off('exit', stop);
    if (existsSync(join(data, 'postmaster.pid'))) {
      server('pg_ctl', ['-D', data, '-w', '-m', 'immediate', 'stop']);
    }
    if (basename(dir).startsWith(PREFIX)) rmSync(dir, { recursive: true });
  };
  process.on('exit', stop);

  try {
    server('initdb', [
      ...['-D', data, '-U', 'postgres', '-A', 'trust'],
      ...['-E', 'UTF8', '--locale=C.UTF-8', '--no-sync'],
    ]);
    const options = [
      "-c listen_addresses=''",
      `-c unix_socket_directories=${dir}`,
      '-c unix_socket_permissions=0700',
      '-c fsync=off',
      '-c timezone=UTC',
    ].join(' ');
    server(
      'pg_ctl',
      ['-D', data, '-w', '-l', join(dir, 'log'), '-o', options, 'start'],
      true
    );
    assertIsolated(dir);
    runSqlSyncOutsideTransaction(dir, `CREATE DATABASE ${DATABASE}`);
    runSqlSync(
      dir,
      readFileSync(join(import.meta.dirname, 'supabase-stub.sql'), 'utf8')
    );
    applyMigrations(dir);
    return { socketDir: dir, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

function runSqlSyncOutsideTransaction(socketDir: string, sql: string) {
  execFileSync('psql', [...psqlArgs(socketDir, 'postgres'), '-c', sql], {
    env: cleanEnv,
    stdio: 'pipe',
  });
}

/** Legacy 3-digit files first, then timestamps, as they were released. */
function applyMigrations(socketDir: string) {
  const files = readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => parseInt(a) - parseInt(b) || (a < b ? -1 : 1));
  const problems: string[] = [];
  for (const file of files) {
    const skip = file in SKIPPED_MIGRATIONS;
    try {
      runSqlSync(socketDir, readFileSync(join(MIGRATIONS, file), 'utf8'));
      if (skip) problems.push(`${file} applies now; stop skipping it`);
    } catch (error) {
      if (skip) continue;
      const { stderr } = error as { stderr?: Buffer };
      problems.push(`${file}: ${/ERROR:.*/.exec(String(stderr))?.[0]}`);
    }
  }
  if (problems.length) {
    throw new Error(`Migrations did not replay:\n${problems.join('\n')}`);
  }
}
