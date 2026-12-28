import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const dir = join(process.cwd(), 'supabase/migrations');
const migrationName = '20261227070500_tranche_guard_allows_account_delete.sql';

function stripComments(sql: string) {
  return sql.replace(/--.*$/gm, '');
}

function applyOrder(a: string, b: string) {
  const legacyA = /^\d{3}_/.test(a);
  const legacyB = /^\d{3}_/.test(b);
  if (legacyA !== legacyB) return legacyA ? -1 : 1;
  return a < b ? -1 : 1;
}

const guard = readdirSync(dir)
  .filter((name) => name.endsWith('.sql'))
  .sort(applyOrder)
  .flatMap((name) => [
    ...stripComments(readFileSync(join(dir, name), 'utf8')).matchAll(
      /CREATE OR REPLACE FUNCTION\s+(?:public\.)?deal_payment_tranches_guard\(\)[\s\S]*?\$\$;/g
    ),
  ])
  .map((match) => match[0])
  .at(-1)!;

const refusal = guard.slice(
  guard.indexOf("TG_OP = 'DELETE'"),
  guard.indexOf("TG_OP = 'INSERT'")
);

describe('[TXW-021] received payments go only with their workspace', () => {
  it('refuses to remove a tranche with money received while its workspace exists', () => {
    expect(refusal).toMatch(
      /IF \(OLD\.received_at IS NOT NULL OR COALESCE\(OLD\.received_amount, 0\) > 0\)\s+AND EXISTS \(SELECT 1 FROM accounts a WHERE a\.id = OLD\.account_id\) THEN\s+RAISE EXCEPTION 'A tranche with money received cannot be removed'/
    );
  });

  it('never lets a deleted deal, pipeline or login take received payments with it', () => {
    expect(refusal).not.toMatch(/\bdeals\b|\bdeal_id\b|\bprofiles\b|auth\./);
  });

  it('answers the same whoever deletes, and keeps the limit on a schedule', () => {
    expect(guard).toContain('SECURITY DEFINER');
    expect(guard).toContain('SET search_path = public');
    expect(guard).toMatch(/IF existing >= 40 THEN/);
  });

  it('replaces the guard in place, leaving the triggers attached', () => {
    const sql = stripComments(readFileSync(join(dir, migrationName), 'utf8'));
    expect(sql).not.toMatch(/\bDROP\b|\bTRIGGER\s+deal_payment/i);
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.deal_payment_tranches_guard() FROM PUBLIC, anon, authenticated;'
    );
  });
});
