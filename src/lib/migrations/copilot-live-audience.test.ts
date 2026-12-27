import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(
    process.cwd(),
    'supabase/migrations/20261225083000_copilot_live_audience.sql'
  ),
  'utf8'
);
const interest = migration.slice(
  migration.indexOf('FUNCTION public.copilot_property_interest_v5('),
  migration.indexOf('FUNCTION public.copilot_live_people(')
);
const people = migration.slice(
  migration.indexOf('FUNCTION public.copilot_live_people(')
);

describe('Helper live audience migration', () => {
  it('[CPL-041] adds new objects only and replaces nothing production uses', () => {
    expect(migration).not.toMatch(/\bDROP\b/);
    expect(migration).not.toMatch(/copilot_property_interest_v[1-4]\(/);
    expect(migration).toContain(
      'ADD COLUMN IF NOT EXISTS personal_sent_at TIMESTAMPTZ'
    );
  });

  it('[CPL-041] reads interest for members only, within what contacts_select lets them see', () => {
    expect(interest).toContain('SECURITY DEFINER');
    expect(interest).toContain('public.is_account_member(p_account_id)');
    expect(interest).toContain('p_roles');
    expect(interest).toMatch(
      /REVOKE ALL ON FUNCTION public\.copilot_property_interest_v5\(UUID, UUID\[\], UUID\[\], TIMESTAMPTZ, TEXT, INT, TEXT\[\]\)\s+FROM PUBLIC, anon;/
    );
  });

  it('[CPL-042] counts five or more portal enquiries within a minute as an import, in both reads', () => {
    for (const sql of [interest, people]) {
      expect(sql).toContain("'Housing', 'Magic Bricks', '99acres'");
      expect(sql).toContain("INTERVAL '1 minute' PRECEDING");
      expect(sql).toMatch(/>= 5/);
    }
  });

  it('[CPL-043] reads the people themselves under the caller’s own policies', () => {
    expect(people).toContain('SECURITY INVOKER');
    expect(people).not.toContain('SECURITY DEFINER');
    expect(people).toContain('c.account_id = p_account_id');
    expect(people).toContain('p_contact_ids[1:1000]');
    expect(people).toMatch(
      /REVOKE ALL ON FUNCTION public\.copilot_live_people\([^)]*\)\s+FROM PUBLIC, anon;/
    );
  });
});
