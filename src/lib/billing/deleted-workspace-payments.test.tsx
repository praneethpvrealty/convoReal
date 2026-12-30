import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import PrivacyPage from '@/app/privacy/page';
import { sweepExpiredPaymentRecords } from './deleted-workspace-payments';

const dir = join(process.cwd(), 'supabase/migrations');
const migrationName = '20261230093000_deleted_workspace_payments.sql';
const stripComments = (sql: string) => sql.replace(/--.*$/gm, '');
const read = (name: string) =>
  stripComments(readFileSync(join(dir, name), 'utf8'));
const sql = read(migrationName);

const columns = [
  ...sql
    .slice(sql.indexOf('CREATE TABLE'), sql.indexOf('CREATE INDEX'))
    .matchAll(/^ {2}([a-z_]+) (?:UUID|TEXT|BIGINT|TIMESTAMPTZ|DATE)\b/gm),
].map((match) => match[1]);

describe('[BIL-011] what is kept when a workspace is deleted', () => {
  it('keeps only the payment itself, never a name or a contact detail', () => {
    expect(columns).toEqual([
      'id',
      'account_id',
      'entry',
      'kind',
      'product',
      'amount_minor',
      'currency',
      'gateway',
      'gateway_payment_ref',
      'gateway_order_ref',
      'gateway_refund_ref',
      'paid_at',
      'deleted_at',
      'retain_until',
    ]);
  });

  it('outlives the account: no foreign key to it', () => {
    expect(sql).not.toMatch(/REFERENCES/i);
  });

  it('copies before the cascade, on every path that deletes an account', () => {
    expect(sql).toMatch(
      /CREATE OR REPLACE TRIGGER keep_deleted_workspace_payments_before_delete\s+BEFORE DELETE ON accounts\s+FOR EACH ROW EXECUTE FUNCTION public\.keep_deleted_workspace_payments\(\);/
    );
    expect(sql).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
  });

  it('reads only payments that went through, and each one once', () => {
    expect(sql).toContain(
      "e.event_type IN ('payment_succeeded', 'subscription_activated')"
    );
    expect(sql).toMatch(
      /c\.type = 'purchase'\s+AND c\.payment_gateway IS NOT NULL/
    );
    expect(sql).toMatch(/o\.status = 'paid'\s+AND NOT EXISTS/);
    expect(sql).toMatch(/WHERE m\.is_charge\s+OR NOT EXISTS/);
    expect(sql).toContain('i.razorpay_payment_id IS NOT NULL');
  });

  it('is closed to every app user', () => {
    expect(sql).toContain(
      'ALTER TABLE deleted_workspace_payments ENABLE ROW LEVEL SECURITY;'
    );
    expect(sql).toContain(
      'REVOKE ALL ON deleted_workspace_payments FROM PUBLIC, anon, authenticated, service_role;'
    );
    expect(sql).toContain(
      'GRANT SELECT ON deleted_workspace_payments TO service_role;'
    );
    expect(sql).toContain(
      'ALTER TABLE deleted_workspace_payment_holds ENABLE ROW LEVEL SECURITY;'
    );
    expect(sql).not.toMatch(/GRANT[^;]*(?:DELETE|TRUNCATE|ALL)[^;]*TO/);
    const policies = readdirSync(dir)
      .filter((name) => name.endsWith('.sql'))
      .filter((name) =>
        /CREATE POLICY[^;]*\bON (?:public\.)?deleted_workspace_payment(?:s|_holds)\b/i.test(
          read(name)
        )
      );
    expect(policies).toEqual([]);
  });

  it('keeps a processed refund beside its payment', () => {
    expect(sql).toMatch(
      /FROM payment_refunds r\s+WHERE r\.account_id = OLD\.id\s+AND r\.kind <> 'unmatched'\s+AND r\.status = 'processed';/
    );
  });

  it('never guesses an amount from a price list', () => {
    expect(sql).not.toMatch(/credit_package_prices|\bprice/i);
  });

  it('dates every record for erasure, seven years after its financial year', () => {
    expect(sql).toMatch(
      /retain_until DATE NOT NULL GENERATED ALWAYS AS \(\s+make_date\(\s+EXTRACT\(YEAR FROM \(paid_at AT TIME ZONE 'Asia\/Kolkata'\) - INTERVAL '3 months'\)::INT \+ 8,\s+3,\s+31\s+\)\s+\) STORED/
    );
  });
});

describe('[BIL-011] erasing records past their date', () => {
  const erase = sql.slice(
    sql.indexOf(
      'CREATE OR REPLACE FUNCTION public.erase_expired_deleted_workspace_payments'
    ),
    sql.indexOf(
      'CREATE OR REPLACE FUNCTION public.keep_deleted_workspace_payments'
    )
  );

  it('erases only what expired before today in India and no hold covers', () => {
    expect(erase).toContain("(NOW() AT TIME ZONE 'Asia/Kolkata')::DATE");
    expect(erase).toMatch(
      /WHERE p\.retain_until < v_today\s+AND NOT EXISTS \(\s+SELECT 1\s+FROM deleted_workspace_payment_holds h/
    );
    expect(erase).toContain(
      '(h.keep_until IS NULL OR h.keep_until >= v_today)'
    );
    expect(sql.match(/DELETE FROM/g)).toHaveLength(1);
  });

  it('waits for a hold being saved, then reads the holds afresh', () => {
    const isolation = erase.indexOf(
      "IF current_setting('transaction_isolation') <> 'read committed' THEN"
    );
    const lock = erase.indexOf(
      'LOCK TABLE deleted_workspace_payment_holds IN SHARE MODE;'
    );
    expect(isolation).toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(isolation);
    expect(erase.indexOf('DELETE FROM')).toBeGreaterThan(lock);
    expect(erase).toContain("SET lock_timeout = '5s'");
  });

  it('starts with everything on hold, and never puts an ended hold back', () => {
    expect(sql).toMatch(
      /INSERT INTO deleted_workspace_payment_holds \(reason\)\s+SELECT 'Retention period not confirmed'\s+WHERE NOT EXISTS \(\s+SELECT 1\s+FROM deleted_workspace_payment_holds\s+WHERE reason = 'Retention period not confirmed'\s+\);/
    );
  });

  it('lets a hold be ended but not removed or rewritten', () => {
    expect(sql).toContain(
      'GRANT SELECT, INSERT ON deleted_workspace_payment_holds TO service_role;'
    );
    expect(sql).toContain(
      'GRANT UPDATE (keep_until) ON deleted_workspace_payment_holds TO service_role;'
    );
  });

  it('leaves the choice to the database', async () => {
    rpc.mockResolvedValueOnce({ data: 2, error: null });
    await expect(sweepExpiredPaymentRecords()).resolves.toBe(2);
    expect(rpc).toHaveBeenCalledWith(
      'erase_expired_deleted_workspace_payments'
    );
  });

  it('reports a failed erase instead of counting it as nothing to do', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: new Error('down') });
    await expect(sweepExpiredPaymentRecords()).rejects.toThrow('down');
  });
});

describe('[BIL-011] what the privacy page says is kept', () => {
  const html = renderToStaticMarkup(<PrivacyPage />);

  it.each([
    'the date of the payment or refund and, where we stored them, its amount and currency',
    'the plan, credit pack or marketplace item',
    'its payment, refund and order or subscription reference numbers',
    'the workspace&#x27;s internal ID and the date it was deleted',
    'seven years after the end of the financial year (April to March) in which the payment or refund was made',
    'We are not erasing any payment record yet',
    'or later if the rules that apply to us need longer',
    'The date of the deletion makes no difference',
    'while a tax or legal proceeding, investigation or claim needs it',
  ])('says: %s', (phrase) => {
    expect(html).toContain(phrase);
  });

  it('never presents a payment record as unmatchable', () => {
    expect(html).toContain('It is not anonymous, though.');
    expect(html).toContain(
      'can be matched to the records Razorpay and Stripe keep'
    );
    expect(html).toContain(
      'the internal ID can be matched to any entry for the same workspace in the administrator log below'
    );
  });

  it('presents the seven-year period as provisional, never as settled law', () => {
    const period = html.slice(
      html.indexOf('id="payment-record-period"'),
      html.indexOf('id="administrator-log"')
    );
    expect(period).toContain('We currently plan to erase');
    expect(period).toContain('This period is provisional.');
    expect(period).toContain('not a confirmed legal requirement');
    expect(html).not.toMatch(/We erase each\s+payment record|required by law/);
  });

  it('describes the administrator log separately, with what it stores', () => {
    const log = html.slice(html.indexOf('id="administrator-log"'));
    expect(log).toContain('this is separate from the payment records');
    expect(log).toContain('archives, reactivates or deletes a workspace');
    expect(log).toContain(
      'the user ID, role and email address of every member'
    );
    expect(log).toContain('Any earlier entries stay too');
    expect(log).toContain(
      'has no set erasure date; the provisional period above does not apply to it'
    );

    const route = readFileSync(
      join(process.cwd(), 'src/app/api/admin/organizations/[id]/route.ts'),
      'utf8'
    );
    expect(route).toMatch(
      /'deleted', \{\s+name: accountRow\.name,\s+member_count: members\.length,\s+members: members\.map\(\(m\) => \(\{\s+user_id: m\.user_id,\s+role: m\.account_role,\s+email: m\.email,\s+\}\)\),\s+\}\);/
    );
  });

  it("says what an owner's own deletion adds to that log", () => {
    const log = html.slice(html.indexOf('id="administrator-log"'));
    expect(log).toContain(
      'When you delete your workspace yourself, we add one entry: that you deleted it, its name and internal ID, your user ID, how many members it had, and the date.'
    );
    expect(log).toContain(
      'That entry holds no email address, so a workspace named after one is logged without its name.'
    );
    expect(log).not.toContain('does not add an entry');

    const route = readFileSync(
      join(process.cwd(), 'src/app/api/account/delete/route.ts'),
      'utf8'
    );
    expect(route).toMatch(
      /logLifecycleEvent\(ctx\.accountId, ctx\.userId, 'deleted', \{\s+name: \/\\S@\\S\/\.test\(ctx\.account\.name\) \? null : ctx\.account\.name,\s+member_count: \(members \?\? \[\]\)\.length \+ 1,\s+owner_user_id: ctx\.userId,\s+deleted_by: 'owner',\s+\}\);/
    );
  });
});
