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
    'If Razorpay or Stripe reports a refund after that, we keep a record of it: which of the two made it, its refund, payment and order IDs, the amounts, the date and whether it went through',
    'holds no name or contact details and does not say which workspace paid, but the IDs can be matched to Razorpay&#x27;s or Stripe&#x27;s own records',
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
    const later = read(
      'supabase/migrations/20261230182500_billing_payments.sql'
    );
    expect(
      later.match(/ALTER TABLE public\.payment_refunds\s+ADD COLUMN[^;]*;/g)
    ).toEqual([expect.stringContaining('gateway TEXT')]);
  });
});

describe('[BIL-012] what the privacy page says about payments to us', () => {
  const start = section.indexOf('id="payments-to-us"');
  const entry = section
    .slice(start, section.indexOf('</p>', start))
    .replace(/<!-- -->/g, '');

  it.each([
    'we keep what it was for, the amount, the currency, the date, and the payment, order, subscription and invoice IDs that Razorpay or Stripe gave it',
    'holds no card or bank details and is deleted with the workspace',
    'Razorpay and Stripe keep their own records',
  ])('says: %s', (phrase) => {
    expect(entry).toContain(phrase);
  });

  it('matches what is stored', () => {
    const sql = read('supabase/migrations/20261230182500_billing_payments.sql');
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
      'currency',
      'gateway',
      'id',
      'invoice_id',
      'kind',
      'order_id',
      'paid_at',
      'payment_id',
      'subscription_id',
      'updated_at',
    ]);
    expect(table).toContain(
      'account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE'
    );
  });
});

describe('[BIL-013] what the privacy page says about billing details', () => {
  it('names every detail a workspace is billed under, and when it goes', () => {
    expect(html).toContain(
      'we store the billing details you enter for paying us: a billing name, address, State or country, and a GSTIN if you give one. Each GST invoice we issue you keeps a copy of them. All of this is deleted with the workspace.'
    );
    const sql = read('supabase/migrations/20270101103807_billing_details.sql');
    const table = sql.slice(
      sql.indexOf('CREATE TABLE'),
      sql.indexOf('ALTER TABLE')
    );
    expect(
      [...table.matchAll(/^ {2}([a-z_]+) (?:UUID|TEXT|TIMESTAMPTZ)/gm)]
        .map((match) => match[1])
        .sort()
    ).toEqual([
      'account_id',
      'address_lines',
      'billing_name',
      'country',
      'created_at',
      'gstin',
      'id',
      'state_code',
      'updated_at',
    ]);
    expect(table).toContain('REFERENCES public.accounts(id) ON DELETE CASCADE');
  });
});

describe('[ACC-045] what the privacy page says about invoices', () => {
  it('names the customer details an invoice stores', () => {
    expect(html).toContain(
      'If you create invoices, we store the details you enter for each customer, which can include their name, address, email address, phone number, GSTIN and PAN.'
    );
    const code = read('src/lib/invoices/types.ts');
    const start = code.indexOf('export interface InvoiceBillTo');
    const billTo = code.slice(start, code.indexOf('}', start));
    for (const field of [
      'name',
      'address_lines',
      'email',
      'phone',
      'gstin',
      'pan',
    ]) {
      expect(billTo).toMatch(new RegExp(`^ {2}${field}\\??:`, 'm'));
    }
  });
});

describe('[ACC-045] what the privacy page says about search, the Helper and AI', () => {
  const start = html.indexOf('id="search-and-ai"');
  const ai = html
    .slice(start, html.indexOf('</section>', start))
    .replace(/<!-- -->/g, '');

  it.each([
    'We do not keep a history of these searches',
    'we save what visitors search for and which listings they open, shortlist or ask about, and show it to that agency',
    'visits to listing pages are deleted with the workspace',
    'Google receives the text you type and the place you pick',
    'We do not save it in our database',
    'answered by Google&#x27;s Gemini AI',
    'receives names of recent contacts, projects and listings in your workspace',
    'We do not keep the recording. We save the text of what you said',
    'up to the first 500 characters of the text sent and of the reply',
    'It does not record which workspace or user made the request',
    'they stay after it is deleted',
    'We also record when you use the Helper',
    'We delete each entry after 30 days',
    'We save the last 5 results the live Helper showed you',
    'We delete each one after 30 days, or when you press Clear history',
  ])('says: %s', (phrase) => {
    expect(ai).toContain(phrase);
  });

  it('matches how much of an AI request is logged, and that it names no workspace', () => {
    expect(read('src/lib/ai/call-log.ts')).toContain(
      'const PREVIEW_CHARS = 500;'
    );
    const sql = read('supabase/migrations/123_ai_call_log.sql');
    expect(sql).not.toMatch(/account_id|user_id/);
  });

  it('matches how long the AI request log is kept, and that a daily job clears it', () => {
    expect(read('src/lib/ai/call-log-retention.ts')).toContain(
      'export const AI_CALL_LOG_DAYS = 30;'
    );
    expect(read('vercel.json')).toContain('/api/cron/ai-call-log-cleanup');
  });

  it('matches how many Helper results are kept, for how long, and that they go with the login', () => {
    expect(read('src/lib/copilot/live/results.ts')).toContain(
      'export const LIVE_RESULT_HISTORY = 5;'
    );
    expect(read('src/lib/copilot/live/saved-results.ts')).toContain(
      'export const LIVE_RESULT_DAYS = 30;'
    );
    const sql = read(
      'supabase/migrations/20261229124300_copilot_live_results.sql'
    );
    expect(sql).toMatch(
      /account_id UUID NOT NULL REFERENCES public\.accounts\(id\) ON DELETE CASCADE/
    );
    expect(sql).toMatch(
      /user_id UUID NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/
    );
    expect(sql).toContain('user_id = (SELECT auth.uid())');
    expect(sql).not.toMatch(/FOR (?:ALL|INSERT|UPDATE|DELETE)\b/);
  });

  it('matches what is saved of a Helper recording', () => {
    const code = read('src/lib/copilot/voice-log.ts');
    expect(code).toContain('heard: input.voice.heard');
    expect(code).toContain('english: input.voice.transcript');
    expect(code).not.toContain('audio');
    expect(
      read('supabase/migrations/20261218040139_copilot_voice_transcripts.sql')
    ).toContain(
      'account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE'
    );
  });
});
