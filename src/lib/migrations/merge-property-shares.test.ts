import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8');
const merge = read('20261230060000_merge_contact_property_shares.sql');
const backfill = read('20261230060100_move_shares_of_merged_contacts.sql');

describe('[PRP-107] moving a duplicate’s listing shares', () => {
  it('only the service role can call it, and only within one account', () => {
    expect(merge).toContain('SECURITY INVOKER');
    expect(merge).toContain('FROM anon, authenticated;');
    expect(merge).toContain('TO service_role;');
    expect(merge).toContain('RAISE EXCEPTION');
  });

  it('deletes no share', () => {
    expect(merge + backfill).not.toMatch(/\bDELETE\b/i);
  });

  it('moves the shares of contacts merged earlier to the end of the merge chain', () => {
    expect(backfill).toContain('WITH RECURSIVE chain AS');
    expect(backfill).toContain('AND NOT w.is_merged');
    expect(backfill).toContain(
      'PERFORM merge_contact_property_shares(r.account_id, r.alias_id, r.winner_id);'
    );
  });
});
