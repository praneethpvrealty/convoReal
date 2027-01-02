import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Reporter, TestModule, Vitest } from 'vitest/node';

import { canRunPostgres } from '../lib/migrations/scratch-postgres';

const TITLE = 'Database tests did not run';

const needsPostgres = (file: string) =>
  /scratchPostgres\(|canRunPostgres/.test(readFileSync(file, 'utf8'));

export const databaseSuites = () =>
  readdirSync('src', { recursive: true, encoding: 'utf8' })
    .map((file) => join('src', file))
    .filter((file) => /(?<!\.integration)\.test\.tsx?$/.test(file))
    .filter(needsPostgres);

function testsNotRun(testModule: TestModule): string | null {
  const tests = [...testModule.children.allTests()];
  const missed = tests.filter(
    (test) => !['passed', 'failed'].includes(test.result().state)
  );
  return missed.length === 0
    ? null
    : `${missed.length} of ${tests.length} tests did not run`;
}

class DatabaseSuiteReporter implements Reporter {
  constructor(private vitest: Vitest) {}

  async onTestRunEnd(testModules: readonly TestModule[]) {
    const inCi = Boolean(process.env.CI) && process.env.CI !== 'false';
    const problems = testModules
      .filter((testModule) => needsPostgres(testModule.moduleId))
      .flatMap((testModule) => {
        const missed = testsNotRun(testModule);
        return missed ? [`${testModule.relativeModuleId}: ${missed}`] : [];
      });

    if (inCi) {
      const included = new Set(
        (await this.vitest.globTestSpecifications()).map((spec) =>
          relative(process.cwd(), spec.moduleId)
        )
      );
      problems.push(
        ...databaseSuites()
          .filter((file) => !included.has(file))
          .map((file) => `${file}: left out by the test configuration`)
      );
    } else if (canRunPostgres) {
      return;
    }
    if (problems.length === 0) return;

    const lines = [
      canRunPostgres
        ? 'Every database test has to run in CI.'
        : 'PostgreSQL was not found: no initdb in PATH or /usr/lib/postgresql.',
      ...problems.sort(),
    ];
    if (!inCi) {
      lines.push('CI fails on this. Run with CI=true to check the same way.');
      this.vitest.logger.warn(`\n${TITLE}. ${lines.join('\n  ')}\n`);
      return;
    }
    this.vitest.logger.error(`\n${TITLE}. ${lines.join('\n  ')}\n`);
    if (process.env.GITHUB_ACTIONS === 'true') {
      this.vitest.logger.log(`::error title=${TITLE}::${lines.join('%0A')}`);
    }
    process.exitCode = 1;
  }
}

/** Database suites skip themselves on a machine without PostgreSQL. That is
 *  fine locally and would go unnoticed in CI, so there it fails the run. */
export const requireDatabaseSuites = () => ({
  name: 'require-database-suites',
  configureVitest({ vitest }: { vitest: Vitest }) {
    vitest.config.reporters.push(new DatabaseSuiteReporter(vitest));
  },
});
