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
const migrationName = '20270101100000_deleted_workspace_payments.sql';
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

  it('never guesses an amount from a price list', () => {
    expect(sql).not.toMatch(/credit_package_prices|\bprice/i);
  });
});

describe('[BIL-011] erasing records past their date', () => {
  it('takes one function, which gives up on a hold still being saved after five seconds', () => {
    expect(sql.match(/DELETE FROM/g)).toHaveLength(1);
    expect(sql).toContain("SET lock_timeout = '5s'");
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
    'the date of the payment or refund, or the date we recorded it, and, where we stored them, its amount and currency',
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
