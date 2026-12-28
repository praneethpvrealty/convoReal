import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');

function latestFunctionBodies(): Map<string, string> {
  const files = readdirSync(DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort(
      (a, b) =>
        Number(a.slice(0, a.indexOf('_'))) - Number(b.slice(0, b.indexOf('_')))
    );
  const bodies = new Map<string, string>();
  for (const file of files) {
    const sql = readFileSync(join(DIR, file), 'utf8');
    for (const match of sql.matchAll(
      /^CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?(\w+)\s*\([\s\S]*?\bAS (\$\w*\$)([\s\S]*?)\2/gim
    )) {
      bodies.set(match[1], match[3]);
    }
  }
  return bodies;
}

const moves = [...latestFunctionBodies()].flatMap(([name, body]) =>
  (body.match(/UPDATE (?:public\.)?profiles\b[^;]*;/gi) ?? [])
    .map((update) => update.replace(/\s+/g, ' '))
    .filter((update) => /\bSET\b.*\baccount_id = .*\bWHERE\b/i.test(update))
    .map((update) => [name, update] as const)
);

describe('[ACC-025] a team does not follow a person to another account', () => {
  it('knows every function that moves a person between accounts', () => {
    expect(moves.map(([name]) => name).sort()).toEqual([
      'redeem_invitation',
      'remove_account_member',
    ]);
  });

  it.each(moves)('%s clears the team as it moves them', (_name, update) => {
    expect(update.slice(0, update.indexOf(' WHERE '))).toMatch(
      /\bteam_id = NULL\b/
    );
  });

  it('keeps the team of a member whose role changes', () => {
    const bodies = latestFunctionBodies();
    for (const name of [
      'set_member_role',
      'set_member_org_role',
      'transfer_account_ownership',
      'sync_legacy_account_role',
    ]) {
      expect(bodies.get(name)).toBeDefined();
      expect(bodies.get(name)).not.toContain('team_id');
    }
  });
});
