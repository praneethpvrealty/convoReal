import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  'supabase/migrations/20261227064500_storage_deletion_jobs.sql',
  'utf8'
);

const body = (name: string) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf('$$;', start));
};

describe('[ACC-020] storage_deletion_jobs migration', () => {
  it('keeps the job when the workspace it cleans up after is deleted', () => {
    const table = sql.slice(
      sql.indexOf('CREATE TABLE'),
      sql.indexOf(');', sql.indexOf('CREATE TABLE'))
    );
    expect(table).not.toMatch(/REFERENCES/);
  });

  it('queues the job inside every workspace and login deletion', () => {
    expect(sql).toMatch(
      /AFTER DELETE ON public\.accounts\s+FOR EACH ROW EXECUTE FUNCTION public\.queue_account_storage_deletion\(\)/
    );
    expect(sql).toMatch(
      /AFTER DELETE ON public\.profiles\s+FOR EACH ROW EXECUTE FUNCTION public\.queue_user_storage_deletion\(\)/
    );
    for (const name of [
      'queue_account_storage_deletion',
      'queue_user_storage_deletion',
    ]) {
      expect(body(name)).toContain('SECURITY DEFINER');
    }
  });

  it('is open to the service role only', () => {
    expect(sql).toContain(
      'ALTER TABLE public.storage_deletion_jobs ENABLE ROW LEVEL SECURITY;'
    );
    expect(sql).not.toMatch(/CREATE POLICY/);
    const functions = [
      ...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g),
    ].map((match) => match[1]);
    expect(functions).toHaveLength(6);
    for (const name of functions) {
      expect(sql).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`
        )
      );
    }
    expect(sql).not.toMatch(/GRANT .* TO (PUBLIC|anon|authenticated)/);
  });

  it('finds shared files by path across workspaces, one row per path', () => {
    const lookup = body('listing_file_accounts');
    expect(lookup).toContain('GROUP BY r.object_path');
    expect(lookup).not.toContain('source_property_id');
    expect(lookup).not.toContain('p_account_id');
  });

  it('limits the in-use check and the repoint to the workspace named', () => {
    expect(
      body('repoint_listing_file').match(/account_id = p_account_id/g)
    ).toHaveLength(3);
    const checks = body('workspace_files_in_use');
    expect(checks.match(/account_id = p_account_id/g)).toHaveLength(
      checks.split('UNION ALL').length
    );
  });

  it('replaces and drops nothing', () => {
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/\bDROP\b/);
  });
});
