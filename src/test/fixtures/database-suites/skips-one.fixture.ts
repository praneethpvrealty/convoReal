import { describe, expect, it } from 'vitest';

import { canRunPostgres } from '../../../lib/migrations/scratch-postgres';

describe('synthetic database suite', () => {
  it('runs', () => {
    expect(typeof canRunPostgres).toBe('boolean');
  });

  it.skip('was switched off', () => {});
});
