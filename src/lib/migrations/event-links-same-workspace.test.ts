import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// What the trigger does is proven against a database by
// `npm run test:local-db`; this holds its shape in the default suite.
const sql = readFileSync(
  join(
    process.cwd(),
    'supabase/migrations/20270101110000_event_links_same_workspace.sql'
  ),
  'utf8'
);

describe('event links stay in their workspace', () => {
  it.each([
    [
      'appointments',
      'account_id, contact_id, contact_ids, property_id, liaison_id',
    ],
    ['todos', 'account_id, contact_id, property_id'],
  ])('[CPL-063] guards inserts and link changes on %s', (table, columns) => {
    expect(sql).toContain(
      `BEFORE INSERT OR UPDATE OF ${columns} ON public.${table}\n`
    );
  });

  it('[CPL-063] sees rows RLS hides, and no client can call it', () => {
    expect(sql).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.event_links_same_workspace\(\)\s+FROM PUBLIC, anon, authenticated;/
    );
    expect(sql).toContain('linked.account_id IS DISTINCT FROM NEW.account_id');
  });
});
