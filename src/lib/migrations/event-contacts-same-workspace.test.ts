import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// What the trigger does is proven against a database by
// `npm run test:local-db`; this holds its shape in the default suite.
const sql = readFileSync(
  join(
    process.cwd(),
    'supabase/migrations/20270101110000_event_contacts_same_workspace.sql'
  ),
  'utf8'
);

describe('event contacts stay in their workspace', () => {
  it.each([
    ['appointments', 'contact_id, contact_ids'],
    ['todos', 'contact_id'],
  ])('[CPL-059] guards inserts and contact changes on %s', (table, columns) => {
    expect(sql).toContain(
      `BEFORE INSERT OR UPDATE OF ${columns} ON public.${table}\n`
    );
  });

  it('[CPL-059] sees contacts RLS hides, and no client can call it', () => {
    expect(sql).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.event_contacts_same_workspace\(\)\s+FROM PUBLIC, anon, authenticated;/
    );
    expect(sql).toContain('c.account_id IS DISTINCT FROM NEW.account_id');
  });
});
