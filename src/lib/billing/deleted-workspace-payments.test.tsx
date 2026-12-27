import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { calls, result } = vi.hoisted(() => ({
  calls: [] as unknown[][],
  result: { value: { data: [], error: null } as unknown },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      calls.push(['from', table]);
      const builder = {
        delete: () => {
          calls.push(['delete']);
          return builder;
        },
        lt: (column: string, value: string) => {
          calls.push(['lt', column, value]);
          return builder;
        },
        select: async () => result.value,
      };
      return builder;
    },
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import PrivacyPage from '@/app/privacy/page';
import { sweepExpiredPaymentRecords } from './deleted-workspace-payments';

const dir = join(process.cwd(), 'supabase/migrations');
const migrationName = '20261227080000_deleted_workspace_payments.sql';
const stripComments = (sql: string) => sql.replace(/--.*$/gm, '');
const read = (name: string) =>
  stripComments(readFileSync(join(dir, name), 'utf8'));
const sql = read(migrationName);

const columns = [
  ...sql
    .slice(sql.indexOf('CREATE TABLE'), sql.indexOf('CREATE INDEX'))
    .matchAll(/^ {2}([a-z_]+) (?:UUID|TEXT|BIGINT|TIMESTAMPTZ|DATE)\b/gm),
].map((match) => match[1]);

describe('[BIL-005] what is kept when a workspace is deleted', () => {
  it('keeps only the payment itself, never a name or a contact detail', () => {
    expect(columns).toEqual([
      'id',
      'account_id',
      'kind',
      'product',
      'amount_minor',
      'currency',
      'gateway',
      'gateway_payment_ref',
      'gateway_order_ref',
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
      'GRANT SELECT, DELETE ON deleted_workspace_payments TO service_role;'
    );
    const policies = readdirSync(dir)
      .filter((name) => name.endsWith('.sql'))
      .filter((name) =>
        /CREATE POLICY[^;]*\bON (?:public\.)?deleted_workspace_payments\b/i.test(
          read(name)
        )
      );
    expect(policies).toEqual([]);
  });

  it('dates every record for erasure, eight years after its financial year', () => {
    expect(sql).toMatch(
      /retain_until DATE NOT NULL GENERATED ALWAYS AS \(\s+make_date\(\s+EXTRACT\(YEAR FROM \(paid_at AT TIME ZONE 'Asia\/Kolkata'\) - INTERVAL '3 months'\)::INT \+ 9,\s+3,\s+31\s+\)\s+\) STORED/
    );
  });
});

describe('[BIL-005] erasing records past their date', () => {
  beforeEach(() => {
    calls.length = 0;
    result.value = { data: [{ id: 'a' }, { id: 'b' }], error: null };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('erases only what expired before today in India', async () => {
    vi.setSystemTime(new Date('2035-03-31T19:00:00Z'));
    await expect(sweepExpiredPaymentRecords()).resolves.toBe(2);
    expect(calls).toEqual([
      ['from', 'deleted_workspace_payments'],
      ['delete'],
      ['lt', 'retain_until', '2035-04-01'],
    ]);
  });

  it('reports a failed erase instead of counting it as nothing to do', async () => {
    result.value = { data: null, error: new Error('down') };
    await expect(sweepExpiredPaymentRecords()).rejects.toThrow('down');
  });
});

describe('[BIL-005] what the privacy page says is kept', () => {
  const text = renderToString(<PrivacyPage />)
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

  it.each([
    'the date of the payment, its amount and its currency',
    'the plan, credit pack or marketplace item',
    'its payment and order or subscription reference numbers',
    "the workspace's internal ID and the date it was deleted",
    'eight years after the end of the financial year (April to March) in which the payment was made',
  ])('says: %s', (phrase) => {
    expect(text).toContain(phrase);
  });
});
