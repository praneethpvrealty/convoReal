import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const GUARDED = '20261007081838_member_management_read_only.sql';

function body(sql: string, functionName: string): string | null {
  const start = sql.search(
    new RegExp(
      `CREATE OR REPLACE FUNCTION (?:public\\.)?${functionName}\\(`,
      'i'
    )
  );
  return start === -1 ? null : sql.slice(start, sql.indexOf('\n$$', start));
}

function latestBody(functionName: string): string {
  const files = readdirSync(DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort(
      (a, b) =>
        Number(a.slice(0, a.indexOf('_'))) - Number(b.slice(0, b.indexOf('_')))
    );
  for (const file of files.reverse()) {
    const found = body(readFileSync(join(DIR, file), 'utf8'), functionName);
    if (found) return found;
  }
  throw new Error(`${functionName} is not defined in any migration`);
}

function profileUpdates(functionName: string): string[] {
  return (latestBody(functionName).match(/UPDATE profiles\b[^;]*;/g) ?? []).map(
    (update) => update.replace(/\s+/g, ' ')
  );
}

function refusals(sql: string): string[] {
  return (sql.match(/\bIF\b[^;]*RAISE EXCEPTION[^;]*;/g) ?? []).map((check) =>
    check.replace(/\s+/g, ' ')
  );
}

describe('[ACC-022] a promoted viewer can write', () => {
  it('clears read-only only when a viewer is given another role', () => {
    expect(profileUpdates('set_member_role')).toEqual([
      "UPDATE profiles SET account_role = p_new_role, is_read_only = CASE WHEN account_role = 'viewer' THEN p_new_role = 'viewer' ELSE is_read_only END WHERE user_id = p_user_id;",
    ]);
  });

  it('clears read-only for the new owner and leaves the former owner alone', () => {
    expect(profileUpdates('transfer_account_ownership')).toEqual([
      "UPDATE profiles SET account_role = 'admin' WHERE user_id = auth.uid();",
      "UPDATE profiles SET account_role = 'owner', is_read_only = FALSE WHERE user_id = p_new_owner_user_id;",
    ]);
  });

  it('clears read-only when a viewer is given another role in a team', () => {
    expect(profileUpdates('set_member_org_role')).toEqual([
      "UPDATE profiles SET org_role = p_new_role, is_read_only = CASE WHEN account_role = 'viewer' AND org_role <> p_new_role THEN FALSE ELSE is_read_only END WHERE user_id = p_user_id;",
    ]);
  });

  it.each([
    ['set_member_role', 9],
    ['set_member_org_role', 9],
    ['transfer_account_ownership', 7],
  ])('%s keeps every refusal it had, in order', (name, count) => {
    const before = refusals(
      body(readFileSync(join(DIR, GUARDED), 'utf8'), name)!
    );
    expect(before).toHaveLength(count);
    expect(refusals(latestBody(name))).toEqual(before);
  });
});
