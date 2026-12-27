import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8');

const body = (sql: string) =>
  sql
    .slice(sql.indexOf('CREATE OR REPLACE FUNCTION'))
    .replace(/copilot_property_interest_v\d/g, 'fn')
    .replace(/, 1\), \d+\);/, ', 1), N);');

describe('copilot property interest audience', () => {
  const migration = read(
    '20261222111500_copilot_property_interest_audience.sql'
  );

  it('[CPL-029] the broadcast audience reads the same interest as the Helper’s answer, up to 500 people', () => {
    expect(migration).not.toMatch(/\bDROP\b/);
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.copilot_property_interest_v4('
    );
    expect(migration).toContain(
      'LIMIT LEAST(GREATEST(COALESCE(p_limit, 6), 1), 500);'
    );
    expect(migration).toContain('WHERE public.is_account_member(p_account_id)');
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.copilot_property_interest_v4(UUID, UUID[], UUID[], TIMESTAMPTZ, TEXT, INT) FROM PUBLIC, anon;'
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.copilot_property_interest_v4(UUID, UUID[], UUID[], TIMESTAMPTZ, TEXT, INT) TO authenticated;'
    );
    expect(body(migration)).toBe(
      body(read('20261027110000_copilot_property_interest_thread.sql'))
    );
  });
});
