import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import PrivacyPage from './page';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

const html = renderToStaticMarkup(PrivacyPage()).replace(/\s+/g, ' ');
const section = html.slice(
  html.indexOf('id="data-deletion"'),
  html.lastIndexOf('</section>')
);

describe('[BIL-006] what the privacy page says about a subscription being cancelled', () => {
  const start = section.indexOf('id="subscriptions-being-cancelled"');
  const entry = section.slice(start, section.indexOf('</p>', start));

  it.each([
    'even one that was never paid for',
    'once the workspace is deleted, whoever deleted it',
    'Until Razorpay confirms that it has ended, we keep the Razorpay subscription ID, the workspace&#x27;s internal ID, the date the plan was due to end if you had already cancelled it, and when and how often we tried, with any error',
    'holds no name or contact details, but the subscription ID can be matched to Razorpay&#x27;s own records',
    'We erase it as soon as Razorpay confirms, and check at least once a day until then',
  ])('says: %s', (phrase) => {
    expect(entry).toContain(phrase);
  });

  it('matches what the queue stores', () => {
    const sql = read(
      'supabase/migrations/20261227113851_subscription_cancellation_queue.sql'
    );
    const table = sql.slice(
      sql.indexOf('CREATE TABLE'),
      sql.indexOf('CREATE INDEX')
    );
    const columns = [
      ...table.matchAll(
        /^ {2}([a-z_]+) (?:UUID|TEXT|INT|BOOLEAN|TIMESTAMPTZ)/gm
      ),
    ].map((match) => match[1]);
    expect(columns).toEqual([
      'id',
      'account_id',
      'razorpay_subscription_id',
      'ends_at',
      'attempts',
      'next_attempt_at',
      'last_error',
      'stuck',
      'created_at',
      'updated_at',
    ]);
  });

  it('matches how often the queue checks, and when it erases an entry', () => {
    const code = read('src/lib/billing/deleted-workspace-subscriptions.ts');
    expect(code).toContain('const LONGEST_RETRY_MINUTES = 24 * 60;');
    expect(code).toContain(
      "const ENDED_STATUSES = ['cancelled', 'completed', 'expired'];"
    );
  });
});

describe('[BIL-009] what the privacy page says about a refund reported later', () => {
  const start = section.indexOf('id="refunds-after-deletion"');
  const entry = section.slice(start, section.indexOf('</p>', start));

  it.each([
    'is deleted with the workspace',
    'we keep a record of it: Razorpay&#x27;s refund, payment and order IDs, the amounts, the date and whether it went through',
    'holds no name or contact details and does not say which workspace paid, but the IDs can be matched to Razorpay&#x27;s own records',
  ])('says: %s', (phrase) => {
    expect(entry).toContain(phrase);
  });

  it('matches what is stored', () => {
    const sql = read('supabase/migrations/20261228121500_payment_refunds.sql');
    const table = sql.slice(
      sql.indexOf('CREATE TABLE'),
      sql.indexOf('CREATE INDEX')
    );
    expect(
      [...table.matchAll(/^ {2}([a-z_]+) (?:UUID|TEXT|INTEGER|TIMESTAMPTZ)/gm)]
        .map((match) => match[1])
        .sort()
    ).toEqual([
      'account_id',
      'amount',
      'created_at',
      'credits_removed',
      'credits_removed_at',
      'credits_removed_by',
      'currency',
      'id',
      'kind',
      'payment_amount',
      'razorpay_order_id',
      'razorpay_payment_id',
      'razorpay_refund_id',
      'refunded_at',
      'status',
      'status_at',
      'updated_at',
    ]);
    expect(table).toContain(
      'account_id UUID REFERENCES public.accounts(id) ON DELETE CASCADE'
    );
  });
});
