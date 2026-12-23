// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';

const importIds = vi.hoisted(() => vi.fn());

vi.mock('@/lib/pulse/tracker', () => ({
  createShowcaseTracker: () => ({ track: vi.fn(), flush: vi.fn() }),
}));
vi.mock('@/components/showcase/ask-property-chat', () => ({
  AskPropertyChat: () => null,
}));
vi.mock('@/components/showcase/showcase-lead-bot', () => ({
  ShowcaseLeadBot: () => null,
}));
vi.mock('@/components/showcase/similar-properties', () => ({
  SimilarProperties: () => null,
}));
vi.mock('@/components/showcase/add-to-inventory', () => ({
  AddToInventory: () => null,
  useShowcaseImportViewers: (ids: string[]) => {
    importIds(ids.length);
    return { offersImport: false };
  },
}));

import { catalogueOverview } from '@/lib/showcase/first-screen';
import { ShowcaseView } from './showcase-view';

const listing = (index: number) =>
  ({
    id: `p-${index}`,
    account_id: 'acct-1',
    title: `Listing number ${index}`,
    description: '',
    price: 10000000,
    location: 'Bengaluru',
    city: 'Bengaluru',
    type: index === 60 ? 'Villa' : 'Commercial Office Space',
    status: 'Available',
    listing_type: 'Sale',
    is_published: true,
    features: [],
    images: [],
    property_code: `PROP-${index}`,
    created_at: new Date(Date.UTC(2026, 0, 100 - index)).toISOString(),
    updated_at: '2026-01-01T00:00:00Z',
  }) as unknown as Property;

const all = Array.from({ length: 60 }, (_, i) => listing(i + 1));
const settings = {
  id: 's1',
  account_id: 'acct-1',
} as unknown as ShowcaseSettings;

function open(initialPropertyId?: string) {
  let resolve!: (rows: Property[]) => void;
  let reject!: (reason: Error) => void;
  const catalogue = new Promise<Property[]>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  render(
    <ShowcaseView
      properties={all.slice(0, 13)}
      catalogue={catalogue}
      overview={catalogueOverview(all, 'Acme', settings, true)}
      settings={settings}
      accountId="acct-1"
      siteName="Acme"
      showcaseStyle="deal-floor"
      initialPropertyId={initialPropertyId}
    />
  );
  return {
    arrive: () => act(async () => resolve(all)),
    fail: () => act(async () => reject(new Error('Connection closed.'))),
  };
}
const heading = (name: string) => screen.queryByRole('heading', { name });
const saveState = (state: object) =>
  window.localStorage.setItem(
    'showcase_state',
    JSON.stringify({ timestamp: Date.now(), ...state })
  );

beforeEach(() => {
  window.localStorage.clear();
  importIds.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}'))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[PRP-100] showcase with a streamed catalogue', () => {
  it('shows whole-catalogue totals first, then the rest of the listings', async () => {
    const page = open();
    expect(heading('All 60 listings')).not.toBeNull();
    expect(screen.getByText('Loading more listings…')).toBeTruthy();
    expect(screen.queryByText('Show more listings')).toBeNull();
    expect(importIds).toHaveBeenLastCalledWith(0);

    await page.arrive();
    expect(heading('All 60 listings')).not.toBeNull();
    expect(screen.queryByText('Loading more listings…')).toBeNull();
    expect(screen.getByText('Show more listings')).toBeTruthy();
    expect(importIds).toHaveBeenLastCalledWith(60);
  });

  it('never says nothing matches while listings are still arriving', async () => {
    saveState({ searchQuery: 'number 60' });
    const page = open();
    expect(screen.queryByText('No matching properties found')).toBeNull();
    expect(heading('Finding matches…')).not.toBeNull();

    await page.arrive();
    expect(heading('1 of 60 listings')).not.toBeNull();
    expect(screen.getAllByText('Listing number 60').length).toBeGreaterThan(0);
  });

  it('keeps shortlisted listings that have not arrived when another is toggled', async () => {
    window.localStorage.setItem(
      'showcase_shortlist:acct-1',
      JSON.stringify(['p-1', 'p-50'])
    );
    const page = open();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Shortlist Listing number 1' })[0]
    );
    expect(
      JSON.parse(window.localStorage.getItem('showcase_shortlist:acct-1')!)
    ).toEqual(['p-50']);
    await page.arrive();
    expect(
      JSON.parse(window.localStorage.getItem('showcase_shortlist:acct-1')!)
    ).toEqual(['p-50']);
  });

  it('does not reopen a shared listing the visitor closed before the rest arrived', async () => {
    const page = open('p-3');
    const saved = () =>
      JSON.parse(window.localStorage.getItem('showcase_state')!)
        .selectedPropertyId;
    expect(saved()).toBe('PROP-3');
    fireEvent.click(
      document.querySelector('.fixed.inset-0 .sticky.top-0 button')!
    );
    expect(saved()).toBeNull();
    await page.arrive();
    expect(saved()).toBeNull();
  });

  it('reopens a remembered listing once it arrives', async () => {
    saveState({ selectedPropertyId: 'PROP-50' });
    const page = open();
    await page.arrive();
    expect(
      JSON.parse(window.localStorage.getItem('showcase_state')!)
        .selectedPropertyId
    ).toBe('PROP-50');
  });

  it('keeps the remembered listing saved when the rest never arrives', async () => {
    saveState({ selectedPropertyId: 'PROP-50' });
    const page = open();
    await page.fail();
    expect(
      JSON.parse(window.localStorage.getItem('showcase_state')!)
        .selectedPropertyId
    ).toBe('PROP-50');
  });

  it('clears the whole shortlist, listings that have not arrived included', () => {
    window.localStorage.setItem(
      'showcase_shortlist:acct-1',
      JSON.stringify(['p-1', 'p-50'])
    );
    open();
    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(
      JSON.parse(window.localStorage.getItem('showcase_shortlist:acct-1')!)
    ).toEqual([]);
  });

  it('counts listings that have not arrived towards the shortlist limit', () => {
    const stored = Array.from({ length: 20 }, (_, i) => `p-${i + 30}`);
    window.localStorage.setItem(
      'showcase_shortlist:acct-1',
      JSON.stringify(stored)
    );
    open();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Shortlist Listing number 1' })[0]
    );
    expect(
      JSON.parse(window.localStorage.getItem('showcase_shortlist:acct-1')!)
    ).toEqual(stored);
  });

  it('offers a reload when the rest never arrives', async () => {
    const page = open();
    await page.fail();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.queryByText('Loading more listings…')).toBeNull();
    expect(document.querySelectorAll('.showcase-listing-card')).toHaveLength(
      12
    );
  });
});
