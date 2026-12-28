import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const MIGRATIONS = join(process.cwd(), 'supabase/migrations');
const FILE = '20261227063000_credit_tx_related_account_set_null.sql';

function statements(file: string) {
  return readFileSync(join(MIGRATIONS, file), 'utf8').replace(/--.*$/gm, '');
}

const migration = statements(FILE);

const ACCOUNT_REFERENCE =
  /^.*\bREFERENCES\s+(?:public\.)?accounts\b\s*(?:\(\s*id\s*\))?(?:\s*ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/gim;

function blockingReferences(sql: string) {
  return [...sql.matchAll(ACCOUNT_REFERENCE)]
    .filter(([text, action]) => {
      const normalised = action?.replace(/\s+/g, ' ').toUpperCase();
      if (normalised === 'CASCADE') return false;
      return normalised !== 'SET NULL' || /\bNOT\s+NULL\b/i.test(text);
    })
    .map(([text]) => text.trim());
}

describe('[CRD-009] deleting a workspace that took part in a referral', () => {
  it('clears the reference on the surviving account’s ledger row', () => {
    expect(migration).toMatch(
      /ADD CONSTRAINT credit_transactions_related_account_set_null_fkey\s+FOREIGN KEY \(related_account_id\) REFERENCES public\.accounts\(id\)\s+ON DELETE SET NULL;/
    );
  });

  it('holds the original key’s check until after the reference is cleared', () => {
    expect(migration).toMatch(
      /ALTER CONSTRAINT credit_transactions_related_account_id_fkey\s+DEFERRABLE INITIALLY DEFERRED;/
    );
  });

  it('voids the referrer’s reward only while the referral is pending', () => {
    expect(migration).toMatch(
      /WHERE r\.referee_account_id = OLD\.id\s+AND r\.status = 'pending'\s+FOR UPDATE OF r;/
    );
    expect(migration).toMatch(
      /\) THEN\s+PERFORM void_pending_referral_tx\(\s+v_referrer, v_pending, NULL, 'the referred workspace was deleted'/
    );
    expect(migration).toMatch(
      /BEFORE DELETE ON public\.accounts\s+FOR EACH ROW EXECUTE FUNCTION public\.void_pending_referral_of_deleted_account\(\);/
    );
  });

  it('voids what the ledger says is pending, not a fixed amount', () => {
    expect(migration).toMatch(
      /SUM\(t\.amount\)[\s\S]*t\.related_account_id = OLD\.id\s+AND t\.bucket = 'pending_referral'/
    );
  });

  it('leaves a reward the ledger already shows as released', () => {
    expect(migration).toMatch(
      /IF v_pending > 0 AND NOT EXISTS \([\s\S]*p\.related_account_id = OLD\.id\s+AND p\.type = 'referral_signup'\s+AND p\.bucket = 'referral'/
    );
  });

  it('never touches a ledger row or a spendable balance itself', () => {
    expect(migration).not.toMatch(
      /\bUPDATE\s+(?!OF\b)|\b(DELETE FROM|INSERT INTO|TRUNCATE)\s/i
    );
  });

  it('stays clear of the statements the Supabase connector holds back', () => {
    expect(readFileSync(join(MIGRATIONS, FILE), 'utf8')).not.toMatch(
      /\bDROP\b/i
    );
  });

  it('removes the referral itself with either account', () => {
    const referrals = statements('086_referrals.sql');
    for (const column of ['referrer_account_id', 'referee_account_id']) {
      expect(referrals).toContain(
        `${column} UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
      );
    }
  });

  it('leaves no other foreign key that refuses an account delete', () => {
    const blocking = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith('.sql'))
      .flatMap((name) =>
        blockingReferences(statements(name)).map((text) => `${name}: ${text}`)
      );
    expect(blocking).toEqual([
      '085_credit_wallets_and_transactions.sql: related_account_id UUID REFERENCES accounts(id)',
    ]);
  });

  it('recognises each kind of reference that would refuse one', () => {
    expect(
      blockingReferences(`
        a UUID REFERENCES accounts(id),
        b UUID REFERENCES public.accounts(id) ON DELETE RESTRICT,
        c UUID NOT NULL REFERENCES accounts(id) ON DELETE SET NULL,
        d UUID REFERENCES accounts(id) ON DELETE SET NULL,
        e UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
      `)
    ).toHaveLength(3);
  });
});
