import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');

function latestBody(functionName: string): string {
  const definition = new RegExp(
    `CREATE OR REPLACE FUNCTION (?:public\\.)?${functionName}\\(`,
    'i'
  );
  const files = readdirSync(DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort(
      (a, b) =>
        Number(a.slice(0, a.indexOf('_'))) - Number(b.slice(0, b.indexOf('_')))
    );
  for (const file of files.reverse()) {
    const sql = readFileSync(join(DIR, file), 'utf8');
    const start = sql.search(definition);
    if (start === -1) continue;
    return sql.slice(start, sql.indexOf('\n$$', start));
  }
  throw new Error(`${functionName} is not defined in any migration`);
}

function profileUpdate(functionName: string): string {
  const updates = latestBody(functionName).match(/UPDATE profiles\b[^;]*;/g);
  expect(updates).toHaveLength(1);
  return updates![0].replace(/\s+/g, ' ');
}

describe('[ACC-023] read-only status does not follow a person to another account', () => {
  it('lets a removed member write in the workspace they are given', () => {
    expect(profileUpdate('remove_account_member')).toBe(
      "UPDATE profiles SET account_id = v_new_account_id, account_role = 'owner', is_read_only = FALSE, team_id = NULL WHERE user_id = p_user_id;"
    );
  });

  it('takes read-only status from the invited role when an invitation is accepted', () => {
    expect(profileUpdate('redeem_invitation')).toBe(
      "UPDATE profiles SET account_id = v_inv.account_id, account_role = v_inv.role, is_read_only = (v_inv.role = 'viewer'), team_id = NULL WHERE user_id = v_caller_id;"
    );
  });

  it('leaves the flag of a read-only agent alone when their role is synced', () => {
    const sync = latestBody('sync_legacy_account_role').replace(/\s+/g, ' ');
    expect(sync.match(/is_read_only :=/g)).toHaveLength(3);
    expect(sync).toContain(
      "IF NEW.org_role = 'org_coordinator' THEN NEW.is_read_only := FALSE; END IF;"
    );
    expect(sync).toContain(
      "IF NEW.account_role = 'viewer' THEN NEW.is_read_only := TRUE; ELSIF NEW.account_role = 'coordinator' THEN NEW.is_read_only := FALSE; END IF;"
    );
  });

  it('keeps set_member_org_role from changing the flag', () => {
    expect(latestBody('set_member_org_role')).not.toContain('is_read_only');
  });
});
