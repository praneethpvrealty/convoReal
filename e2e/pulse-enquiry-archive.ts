import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import tailwind from '@tailwindcss/postcss';
import { build, type Plugin } from 'esbuild';
import { chromium, type Page } from 'playwright';
import postcss from 'postcss';
import { quote } from '../src/lib/migrations/scratch-postgres';
import {
  ACCOUNT,
  ENQUIRIES,
  OTHER_ACCOUNT,
  pulseEnquiryDatabase,
  type Person,
} from '../src/test/pulse-enquiry-database';
import { check, summary } from './support/assert.mjs';

const ORIGIN = 'http://localhost:4173';
const SHOTS = 'e2e/shots';
const PREINSTALLED = '/opt/pw-browsers/chromium';
const SCALAR = ['set_pulse_enquiry_archived', 'archive_old_pulse_enquiries'];

const ENTRY = `
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { EnquiriesPanel } from '@/components/pulse/enquiries-panel';
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={client}>
    <EnquiriesPanel accountId={window.fixture.accountId} />
    <Toaster />
  </QueryClientProvider>
);`;

const saved = (n: number, action = 'add') => ({
  id: `event-${n}`,
  created_at: new Date(Date.now() - n * 3_600_000).toISOString(),
  metadata: { action },
  property: {
    id: `property-${n}`,
    title: `Fixture Shortlisted Plot ${n}`,
    property_code: `FIX-${n}`,
    price: n * 10_000_000,
    rent_per_month: null,
    status: 'Available',
    images: [],
  },
});
const SHORTLIST = [saved(1), saved(2), saved(3, 'remove')];

const STUBS: Record<string, string> = {
  '@/hooks/useAuth': 'export const useAuth = () => window.fixture.auth;',
  'next/navigation':
    'export const useRouter = () => ({ push: (to) => { window.fixture.pushed = to; } });',
};

const stubs: Plugin = {
  name: 'fixture-stubs',
  setup(builder) {
    builder.onResolve(
      { filter: /^(@\/hooks\/useAuth|next\/navigation)$/ },
      (a) => ({
        path: a.path,
        namespace: 'fixture',
      })
    );
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (a) => ({
      contents: STUBS[a.path],
      loader: 'js',
    }));
  },
};

async function bundle() {
  const js = await build({
    stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'iife',
    plugins: [stubs],
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(ORIGIN),
      'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"fixture-key"',
      'process.env': '{}',
    },
  });
  const from = 'src/app/globals.css';
  const css = await postcss([tailwind()]).process(readFileSync(from, 'utf8'), {
    from,
  });
  return { js: js.outputFiles[0].text, css: css.css };
}

const db = pulseEnquiryDatabase();
let person: Person = 'manager';
let outage: string | null = null;
const rpcs: string[] = [];
const refused: string[] = [];

function answer(name: string, args: Record<string, unknown>) {
  const list = Object.entries(args)
    .map(([key, value]) => {
      if (!/^p_[a-z_]+$/.test(key)) throw new Error(`Unexpected ${key}`);
      return `${key} => ${quote(value === null ? null : String(value))}`;
    })
    .join(', ');
  const call = `public.${name}(${list})`;
  return db.as(
    person,
    SCALAR.includes(name)
      ? `SELECT to_json(${call})`
      : `SELECT COALESCE(json_agg(t), '[]') FROM ${call} t`
  );
}

async function serve(page: Page, assets: { js: string; css: string }) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) {
      refused.push(url.origin);
      return route.abort();
    }
    if (url.pathname === '/app.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: assets.js,
      });
    if (url.pathname === '/app.css')
      return route.fulfill({ contentType: 'text/css', body: assets.css });
    if (url.pathname === '/rest/v1/showcase_events')
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(
          url.searchParams.get('select') === 'session_key'
            ? { session_key: 'fixture-session' }
            : SHORTLIST
        ),
      });
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
    if (!rpc)
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en" class="dark"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body class="bg-background p-6"><div id="root"></div><script src="/app.js"></script></body></html>`,
      });
    rpcs.push(rpc);
    if (outage === rpc) return route.abort('internetdisconnected');
    try {
      return await route.fulfill({
        contentType: 'application/json',
        body: answer(rpc, route.request().postDataJSON()),
      });
    } catch (error) {
      const message = String(error).match(/ERROR:\s+(.*)/)?.[1] ?? 'failed';
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ code: '42501', message }),
      });
    }
  });
}

async function open(page: Page, as: Person, accountId = ACCOUNT) {
  person = as;
  outage = null;
  await page.goto('about:blank');
  await page.addInitScript((fixture) => Object.assign(window, { fixture }), {
    accountId,
    auth: {
      profileLoading: false,
      orgRole: as === 'manager' ? 'org_manager' : 'org_agent',
      canSendMessages: true,
      isReadOnly: as === 'readOnly',
    },
  });
  await page.goto(ORIGIN);
  await page.getByText('Loading enquiries…').waitFor({ state: 'detached' });
}

const rows = (page: Page) => page.locator('[data-pulse-enquiries] ul > li');
const tab = (page: Page, name: 'Active' | 'Archived') =>
  page.getByRole('button', { name, exact: true }).click();
const bulk = (page: Page) =>
  page.getByRole('button', { name: /Archive older than/ });
const count = (name: string) => rpcs.filter((rpc) => rpc === name).length;

async function shows(page: Page, name: string, total: number) {
  const settled = await page
    .waitForFunction(
      (n) =>
        document.querySelectorAll('[data-pulse-enquiries] ul > li').length ===
          n && !document.body.innerText.includes('Loading enquiries'),
      total,
      { timeout: 8_000 }
    )
    .then(() => true)
    .catch(() => false);
  check(name, settled, `${await rows(page).count()} of ${total} rows`);
}

async function appears(page: Page, name: string, text: string | RegExp) {
  const seen = await page
    .getByText(text)
    .first()
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  check(name, seen, String(text));
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const assets = await bundle();
  const executablePath =
    process.env.E2E_CHROMIUM?.trim() ||
    (existsSync(PREINSTALLED) ? PREINSTALLED : undefined);
  const browser = await chromium.launch({ executablePath });
  try {
    db.start();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 1000 },
      deviceScaleFactor: 2,
    });
    const crashes: string[] = [];
    page.on('pageerror', (error) => crashes.push(error.message));
    await serve(page, assets);

    db.seed();
    await open(page, 'manager');
    await shows(page, 'every fake enquiry starts in Active', 12);
    const lead = 'enquiry from Fixture Fresh';
    await page.getByLabel(`Archive ${lead}`).click();
    await appears(page, 'archiving one says so', 'Enquiry archived');
    await shows(page, 'the archived row leaves Active', 11);
    await page.getByRole('button', { name: 'Undo' }).click();
    await shows(page, 'Undo puts it back', 12);
    await page.getByLabel(`Archive ${lead}`).click();
    await shows(page, 'it can be archived again', 11);
    await tab(page, 'Archived');
    await shows(page, 'it is listed under Archived', 1);
    await page.getByLabel(`Restore ${lead}`).click();
    await appears(
      page,
      'an emptied Archived list says so',
      'Nothing archived here'
    );
    await tab(page, 'Active');
    await shows(page, 'restoring returns it to Active', 12);

    await page
      .getByRole('button', { name: /^See shortlist of/ })
      .first()
      .click();
    await appears(
      page,
      'a shortlist row opens the shortlist',
      '2 properties shortlisted · 1 removed'
    );
    check(
      'and each property on it opens its listing',
      (await page
        .getByRole('link', { name: /Fixture Shortlisted Plot 2/ })
        .getAttribute('href')) === '/inventory?propertyId=property-2'
    );
    await page.screenshot({ path: `${SHOTS}/pulse-shortlist.png` });
    await page.keyboard.press('Escape');

    let prompt = '';
    page.once('dialog', (dialog) => {
      prompt = dialog.message();
      void dialog.dismiss();
    });
    await bulk(page).click();
    check(
      'the bulk step explains itself first',
      /30 days\?.*awaiting approval stay.*whole team/.test(prompt),
      prompt
    );
    check(
      'cancelling archives nothing',
      count('archive_old_pulse_enquiries') === 0 &&
        db.feed('manager', true).length === 0
    );
    page.once('dialog', (dialog) => void dialog.accept());
    await bulk(page).click();
    await appears(
      page,
      'confirming reports the total',
      '8 enquiries archived.'
    );
    await shows(page, 'recent and pending rows stay in Active', 4);
    await page.screenshot({ path: `${SHOTS}/pulse-archive-active.png` });
    check(
      'another account is untouched',
      db.feed('outsider', false, OTHER_ACCOUNT).length === 1
    );
    await tab(page, 'Archived');
    await shows(page, 'the rest are under Archived', 8);
    await page.screenshot({ path: `${SHOTS}/pulse-archive-archived.png` });

    db.admin(
      `UPDATE property_ratings SET rating = 9, updated_at = now() WHERE id = '${ENQUIRIES.oldRating}'`
    );
    await open(page, 'manager');
    await shows(page, 'a changed rating brings its row back to Active', 5);
    await appears(page, 'with the new rating', 'Rated Fixture Plot 9/10.');

    await open(page, 'readOnly');
    await shows(page, 'a read-only member sees Active', 5);
    check(
      'and is offered no archive control',
      (await page.getByLabel(/^Archive enquiry/).count()) === 0 &&
        (await bulk(page).count()) === 0
    );
    await tab(page, 'Archived');
    await shows(page, 'and sees Archived', 7);
    check(
      'and is offered no restore control',
      (await page.getByLabel(/^Restore enquiry/).count()) === 0
    );

    await open(page, 'outsider');
    await appears(
      page,
      'an outsider asking for this account gets nothing',
      /No active enquiries/
    );
    await bulk(page).evaluate(() => {
      window.confirm = () => true;
    });
    await bulk(page).click();
    await appears(
      page,
      'and a refused bulk step is reported',
      'Could not archive old enquiries. Try again.'
    );
    await open(page, 'outsider', OTHER_ACCOUNT);
    await shows(page, 'and sees only their own enquiry', 1);

    db.seed();
    await open(page, 'agent');
    outage = 'set_pulse_enquiry_archived';
    const first = page.getByLabel(/^Archive enquiry/).first();
    await first.click();
    await appears(
      page,
      'a lost connection is reported',
      'Could not update the enquiry. Try again.'
    );
    await shows(page, 'and the row stays', 12);
    outage = null;
    await first.click();
    await shows(page, 'and a retry works', 11);
    outage = 'pulse_enquiry_feed';
    await tab(page, 'Archived');
    await appears(
      page,
      'a list that cannot load is not called empty',
      'Enquiries could not be loaded. Refresh to retry.'
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, 'manager');
    await shows(page, 'the panel works at phone width', 11);
    check(
      'without scrolling sideways',
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    );
    await page.screenshot({
      path: `${SHOTS}/pulse-archive-narrow.png`,
      fullPage: true,
    });
    check('nothing crashed', crashes.length === 0, crashes.join('; '));
    check(
      'nothing outside the page was called',
      refused.length === 0,
      refused.join(', ')
    );
  } finally {
    await browser.close();
    db.stop();
  }
  if (!summary()) process.exitCode = 1;
}

void main();
