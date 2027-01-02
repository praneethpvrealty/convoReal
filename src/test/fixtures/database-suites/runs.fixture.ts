import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  canRunPostgres,
  scratchPostgres,
} from '../../../lib/migrations/scratch-postgres';

const db = scratchPostgres('database_suite_fixture');

describe.skipIf(!canRunPostgres)('synthetic database suite', () => {
  beforeAll(() => db.start(), 60_000);
  afterAll(() => db.stop());

  it('adds up', () => {
    expect(db.sql('postgres', 'SELECT 1 + 1;')).toBe('2');
  });
});
