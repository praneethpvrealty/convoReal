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

describe('[ACC-024] storage_deletion_jobs migration', () => {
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
    expect(functions).toHaveLength(7);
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

  it('skips everything outside the folders asked about before resolving a path', () => {
    const lookup = body('listing_file_accounts');
    const filter = lookup.indexOf('WHERE o.value LIKE ANY');
    expect(lookup.slice(0, filter)).toContain('WITH shown AS MATERIALIZED');
    expect(lookup.slice(0, filter)).not.toContain('storage_object_path');
    expect(lookup.slice(filter)).toMatch(
      /storage_object_path\(value\) AS object_path\s+FROM shown/
    );
    expect(lookup.slice(filter)).toContain(
      `'%' || regexp_replace(w, '[^/]*$', '') || '%'`
    );
  });

  it('keeps flow media that a marketplace item, a flow or a chat uses', () => {
    const inUse = body('flow_media_in_use');
    expect([...inUse.matchAll(/FROM public\.(\w+)/g)].map((m) => m[1])).toEqual(
      ['marketplace_item_nodes', 'flow_nodes', 'messages']
    );
    expect(inUse).not.toContain('account_id');
    expect(inUse).toContain('strpos(r.value, t.path) > 0');
  });

  it('repoints every other record it counts as showing a shared file', () => {
    const lookup = body('listing_file_accounts');
    const counted = [
      ...lookup.matchAll(
        /SELECT account_id, (\w+)(?: AS value)? FROM public\.(\w+)/g
      ),
    ].map(([, column, table]) => `${table}.${column}`);
    const repointed = [
      ...body('repoint_listing_file').matchAll(/\('(\w+)', '(\w+)'\)/g),
    ].map(([, table, column]) => `${table}.${column}`);
    expect(counted.sort()).toEqual([
      'ad_campaigns.image_url',
      'agency_articles.image_url',
      'broadcasts.header_media_url',
      'message_templates.header_media_url',
      'messages.media_url',
      'occasion_greetings.image_path',
      'showcase_settings.brand_image_url',
    ]);
    expect(repointed.sort()).toEqual(counted);
  });

  it('limits the in-use check and the repoint to the workspace named', () => {
    const repoint = body('repoint_listing_file');
    expect(repoint.match(/UPDATE public\./g)).toHaveLength(3);
    expect(repoint.match(/account_id = p_account_id/g)).toHaveLength(2);
    expect(repoint).toMatch(/WHERE account_id = \$1[\s\S]*USING p_account_id,/);
    const checks = body('workspace_files_in_use');
    expect(checks.match(/account_id = p_account_id/g)).toHaveLength(
      checks.split('UNION ALL').length
    );
  });

  it('replaces and drops nothing', () => {
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/\bDROP\b/);
  });
});
