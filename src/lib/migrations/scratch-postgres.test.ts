import { afterEach, describe, expect, it, vi } from 'vitest';
import { canRunPostgres, scratchPostgres } from './scratch-postgres';

describe('scratch Postgres', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('runs nothing before its own server is up', () => {
    expect(() => scratchPostgres('unstarted').sql('postgres', '')).toThrow(
      'not running'
    );
  });

  it.skipIf(!canRunPostgres)(
    'ignores connection settings that point at another server',
    async () => {
      vi.stubEnv('PGHOSTADDR', '127.0.0.1');
      vi.stubEnv('PGPORT', '1');
      vi.stubEnv('PGSERVICE', 'elsewhere');
      vi.stubEnv('PGOPTIONS', '-c search_path=elsewhere');
      const db = scratchPostgres('isolated');
      const where = `SELECT inet_server_addr() IS NULL, current_setting('data_directory') LIKE '%isolated-%'`;
      try {
        db.start();
        expect(db.sql('postgres', where)).toBe('t|t');
        expect(await db.session('postgres', where)).toBe('t|t');
      } finally {
        db.stop();
      }
      expect(() => db.sql('postgres', where)).toThrow('not running');
    }
  );
});
