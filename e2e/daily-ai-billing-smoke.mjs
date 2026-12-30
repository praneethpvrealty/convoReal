import { mkdirSync, writeFileSync } from 'node:fs';

import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

import {
  prepareSmokeAccount,
  resetSmokeWallet,
  smokeIdentity,
} from './support/ai-smoke-account.mjs';

const baseUrl = required('E2E_BASE_URL').replace(/\/$/, '');
const supabaseUrl = required('NEXT_PUBLIC_SUPABASE_URL');
const serviceRoleKey = required('SUPABASE_SERVICE_ROLE_KEY');
const identity = smokeIdentity(process.env);
const evidenceDir =
  process.env.AI_SMOKE_ARTIFACT_DIR || 'test-results/ai-billing-smoke';

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function wallet(accountId) {
  const { data, error } = await admin
    .from('credit_wallets')
    .select('total_credits')
    .eq('account_id', accountId)
    .single();
  if (error || !data)
    throw new Error(
      `Could not read smoke wallet: ${error?.message ?? 'no wallet'}`
    );
  return data.total_credits;
}

async function ledger(accountId) {
  const { data, error } = await admin
    .from('credit_transactions')
    .select('type, amount, ai_feature, description, balance_after')
    .eq('account_id', accountId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Could not read smoke ledger: ${error.message}`);
  return data ?? [];
}

async function login(password) {
  const chromiumBrowser = await chromium.launch({ headless: true });
  const context = await chromiumBrowser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel(/email/i).first().fill(identity.email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), {
    timeout: 60_000,
  });
  return { chromiumBrowser, page };
}

async function post(page, path, body) {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        body: await response.json().catch(() => null),
      };
    },
    { path, body }
  );
}

async function verifyRefundRpc(accountId) {
  const before = await wallet(accountId);
  const { data: burned, error: burnError } = await admin.rpc(
    'burn_credits_tx',
    {
      p_account_id: accountId,
      p_feature: 'event_parse',
      p_cost: 3,
      p_hard_block: true,
    }
  );
  if (burnError || !(Array.isArray(burned) ? burned[0] : burned)?.success) {
    throw new Error(
      `Refund probe burn failed: ${burnError?.message ?? 'not successful'}`
    );
  }
  const { data: refunded, error: refundError } = await admin.rpc(
    'refund_credits_tx',
    {
      p_account_id: accountId,
      p_feature: 'event_parse',
      p_cost: 3,
      p_description: 'daily production AI billing smoke refund probe',
    }
  );
  if (refundError || !(Array.isArray(refunded) ? refunded[0] : refunded)) {
    throw new Error(
      `Refund probe failed: ${refundError?.message ?? 'no response'}`
    );
  }
  expect(
    (await wallet(accountId)) === before,
    'Refund probe did not restore the starting balance'
  );
  const transactions = await ledger(accountId);
  expect(
    transactions.filter(
      (transaction) =>
        transaction.type === 'ai_burn' &&
        transaction.ai_feature === 'event_parse' &&
        transaction.amount === -3
    ).length >= 2,
    'Refund probe did not write its matching burn ledger row'
  );
  expect(
    transactions.filter(
      (transaction) =>
        transaction.type === 'refund' &&
        transaction.ai_feature === 'event_parse' &&
        transaction.amount === 3
    ).length === 1,
    'Refund probe did not write exactly one refund ledger row'
  );
}

async function main() {
  mkdirSync(evidenceDir, { recursive: true });
  const checks = [];
  const record = (name, detail) => {
    checks.push({ name, pass: true, detail });
    console.log(`PASS  ${name} — ${detail}`);
  };

  let browser;
  try {
    const smoke = await prepareSmokeAccount(admin, identity);
    const { accountId } = smoke;
    await resetSmokeWallet(admin, identity, smoke, 16);
    browser = await login(smoke.password);

    const description = await post(
      browser.page,
      '/api/ai/generate-description',
      {
        title: 'Daily smoke-test apartment in Koramangala',
        type: 'Apartment',
        location: 'Koramangala, Bengaluru',
        bedrooms: 2,
        area: 1200,
        areaUnit: 'Sq.Ft.',
        features: ['Test-only request'],
      }
    );
    expect(
      description.status === 200 &&
        typeof description.body?.description === 'string',
      `Description failed: ${JSON.stringify(description)}`
    );
    expect(
      (await wallet(accountId)) === 6,
      `Description should burn 10 credits; balance is ${await wallet(accountId)}`
    );
    expect(
      (await ledger(accountId)).filter(
        (transaction) =>
          transaction.type === 'ai_burn' &&
          transaction.ai_feature === 'property_description' &&
          transaction.amount === -10
      ).length === 1,
      'Description did not write exactly one matching burn ledger row'
    );
    record('description burn', '200 response and exactly 10 credits burned');

    const event = await post(browser.page, '/api/ai/parse-event', {
      text: 'Schedule a smoke-test site visit tomorrow at 11 AM.',
    });
    expect(
      event.status === 200 && event.body?.data?.draft,
      `Event parsing failed: ${JSON.stringify(event)}`
    );
    expect(
      (await wallet(accountId)) === 3,
      `Event parsing should burn 3 credits; balance is ${await wallet(accountId)}`
    );
    expect(
      (await ledger(accountId)).filter(
        (transaction) =>
          transaction.type === 'ai_burn' &&
          transaction.ai_feature === 'event_parse' &&
          transaction.amount === -3
      ).length === 1,
      'Event parsing did not write exactly one matching burn ledger row'
    );
    record('event-parse burn', '200 response and exactly 3 credits burned');

    await verifyRefundRpc(accountId);
    record(
      'refund RPC',
      'burn/refund pair returned wallet to the starting balance'
    );

    await resetSmokeWallet(admin, identity, smoke, 0);
    const insufficient = await post(
      browser.page,
      '/api/ai/generate-description',
      {
        title: 'Insufficient-credit smoke-test apartment',
        type: 'Apartment',
      }
    );
    expect(
      insufficient.status === 402 &&
        /Insufficient credits/i.test(insufficient.body?.error ?? ''),
      `Insufficient-credit response was not user-facing: ${JSON.stringify(insufficient)}`
    );
    expect(
      (await wallet(accountId)) === 0,
      'Insufficient-credit request changed the wallet'
    );
    record(
      'insufficient-credit error',
      '402 response exposes a retry-safe user error and burns nothing'
    );

    const tx = await ledger(accountId);
    expect(
      tx.length === 0,
      'The zero-credit test should not write a ledger row after reset'
    );
    await browser.page.screenshot({
      path: `${evidenceDir}/logged-in.png`,
      fullPage: true,
    });
  } catch (error) {
    checks.push({
      name: 'smoke run',
      pass: false,
      detail: error instanceof Error ? error.message : String(error),
    });
    console.error(error);
  } finally {
    if (browser) await browser.chromiumBrowser.close();
    writeFileSync(
      `${evidenceDir}/summary.json`,
      `${JSON.stringify({ checks, at: new Date().toISOString() }, null, 2)}\n`
    );
  }

  if (checks.some((check) => !check.pass)) process.exit(1);
}

main();
