import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { canRunPostgres } from '@/lib/migrations/scratch-postgres';

const FIXTURES = 'src/test/fixtures/database-suites';
const NO_POSTGRES = { PATH: '', POSTGRES_LIB_DIR: '/nonexistent' };

const vitest = (args: string[], env: Record<string, string>) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    const child = execFile(
      process.execPath,
      [
        join(process.cwd(), 'node_modules/vitest/vitest.mjs'),
        'run',
        ...['--config', `${FIXTURES}/vitest.config.ts`],
        ...args,
      ],
      {
        env: {
          NODE_ENV: 'test',
          NO_COLOR: '1',
          PATH: process.env.PATH ?? '',
          HOME: process.env.HOME ?? '',
          ...env,
        } as NodeJS.ProcessEnv,
      },
      (_, stdout, stderr) =>
        resolve({ code: child.exitCode ?? -1, output: stdout + stderr })
    );
  });

const fixture = (name: string, env: Record<string, string>) =>
  vitest([`${FIXTURES}/${name}.fixture.ts`], env);

describe.concurrent('required database suites', { timeout: 60_000 }, () => {
  it.skipIf(!canRunPostgres)(
    'pass in CI when PostgreSQL is there and every test ran',
    async ({ expect }) => {
      const { code, output } = await fixture('runs', { CI: 'true' });
      expect(output).toMatch(/Tests\s+1 passed \(1\)/);
      expect(output).not.toContain('did not run');
      expect(code).toBe(0);
    }
  );

  it('fail in CI when PostgreSQL is missing', async ({ expect }) => {
    const { code, output } = await fixture('runs', {
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      ...NO_POSTGRES,
    });
    expect(output).toMatch(/Tests\s+1 skipped \(1\)/);
    expect(output).toMatch(
      /^::error title=Database tests did not run::PostgreSQL was not found.*runs\.fixture\.ts: 1 of 1 tests did not run/m
    );
    expect(code).toBe(1);
  });

  it('only warn on a local machine without PostgreSQL', async ({ expect }) => {
    const { code, output } = await fixture('runs', NO_POSTGRES);
    expect(output).toContain('PostgreSQL was not found');
    expect(output).toContain('runs.fixture.ts: 1 of 1 tests did not run');
    expect(output).toContain('CI fails on this');
    expect(code).toBe(0);
  });

  it('fail in CI when one test is skipped', async ({ expect }) => {
    const { code, output } = await fixture('skips-one', { CI: 'true' });
    expect(output).toContain('skips-one.fixture.ts: 1 of 2 tests did not run');
    expect(code).toBe(1);
  });

  it('fail in CI when a suite is left out of the run', async ({ expect }) => {
    const { code, output } = await vitest(
      [
        `${FIXTURES}/unrelated.fixture.ts`,
        ...['--exclude', 'src/test/database-suites.test.ts'],
      ],
      { CI: 'true' }
    );
    expect(output).toContain(
      'src/test/database-suites.test.ts: left out by the test configuration'
    );
    expect(code).toBe(1);
  });

  it('leave other skipped tests alone', async ({ expect }) => {
    const { code, output } = await fixture('unrelated', { CI: 'true' });
    expect(output).toMatch(/1 passed \| 1 skipped/);
    expect(output).not.toContain('did not run');
    expect(code).toBe(0);
  });
});

it('covers every suite that starts a scratch PostgreSQL', async () => {
  const { databaseSuites } = await import('./database-suites');
  expect(databaseSuites()).toEqual(
    expect.arrayContaining([
      'src/lib/migrations/handoff-visible-contacts.test.ts',
      'src/test/database-suites.test.ts',
    ])
  );
});
