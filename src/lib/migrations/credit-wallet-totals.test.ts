import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const dir = join(process.cwd(), 'supabase/migrations');
const BUCKETS = [
  'monthly_credits',
  'bonus_credits',
  'referral_credits',
  'purchased_credits',
  'promo_credits',
];

function applyOrder(a: string, b: string) {
  const legacyA = /^\d{3}_/.test(a);
  const legacyB = /^\d{3}_/.test(b);
  if (legacyA !== legacyB) return legacyA ? -1 : 1;
  return a < b ? -1 : 1;
}

const live = new Map<string, string>();
for (const name of readdirSync(dir)
  .filter((file) => file.endsWith('.sql'))
  .sort(applyOrder)) {
  const sql = readFileSync(join(dir, name), 'utf8').replace(/--.*$/gm, '');
  for (const match of sql.matchAll(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\([\s\S]*?\$(\w*)\$([\s\S]*?)\$\2\$/gi
  )) {
    live.set(match[1], match[3]);
  }
}

function assignments(body: string) {
  return [
    ...body.matchAll(/UPDATE\s+(?:public\.)?credit_wallets\s+SET([\s\S]*?);/gi),
  ].map((match) => match[1].split(/\bWHERE\b/i)[0]);
}

function sets(assignment: string, column: string) {
  return new RegExp(`(?<![\\w.])${column}\\s*=`).test(assignment);
}

describe('[CRD-008] wallet buckets and their total move together', () => {
  it('sets total_credits in every statement that sets a bucket', () => {
    const checked: string[] = [];
    const broken: string[] = [];
    for (const [name, body] of live) {
      for (const assignment of assignments(body)) {
        if (!BUCKETS.some((bucket) => sets(assignment, bucket))) continue;
        checked.push(name);
        if (!sets(assignment, 'total_credits')) broken.push(name);
      }
    }
    expect(broken).toEqual([]);
    expect(checked).toEqual(
      expect.arrayContaining([
        'grant_referral_credits_tx',
        'promote_pending_referral_tx',
        'grant_subscription_credits_tx',
        'purchase_credits_tx',
        'burn_credits_tx',
      ])
    );
  });

  it('settles a referral only while it is still pending', () => {
    const sql = readFileSync(
      join(dir, '20261227071500_referral_grants_atomic.sql'),
      'utf8'
    );
    const settle = sql.slice(
      sql.indexOf('FUNCTION public.settle_pending_referral_tx'),
      sql.indexOf('FUNCTION public.convert_referral_tx')
    );
    expect(settle).toMatch(
      /WHERE id = p_referral_id AND status = 'pending'\s+RETURNING \* INTO r;\s+IF NOT FOUND THEN\s+RETURN FALSE;/
    );
  });

  it('releases the sign-up reward when a pending referral converts', () => {
    const sql = readFileSync(
      join(dir, '20261227071500_referral_grants_atomic.sql'),
      'utf8'
    );
    const convert = sql.slice(
      sql.indexOf('FUNCTION public.convert_referral_tx'),
      sql.indexOf('FUNCTION public.pay_referral_passive_tx')
    );
    expect(convert).toMatch(
      /WHEN r\.status = 'pending' THEN GREATEST\(pending_referral_credits - p_signup_amount, 0\)/
    );
    expect(convert).toMatch(
      /IF r\.status = 'pending' THEN\s+PERFORM grant_referral_credits_tx\(\s+r\.referrer_account_id, p_signup_amount, 'referral_signup'/
    );
  });

  it('keeps every referral function to the service role', () => {
    const sql = readFileSync(
      join(dir, '20261227071500_referral_grants_atomic.sql'),
      'utf8'
    );
    for (const name of [
      'record_referral_signup_tx',
      'settle_pending_referral_tx',
      'convert_referral_tx',
      'pay_referral_passive_tx',
    ]) {
      expect(sql).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`
        )
      );
      expect(sql).toMatch(
        new RegExp(
          `GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) TO service_role;`
        )
      );
    }
  });
});
