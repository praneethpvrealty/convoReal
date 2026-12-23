// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
    )
  );
});

const askChat = vi.hoisted(() => vi.fn(() => null));

vi.mock('@/lib/pulse/tracker', () => ({
  createShowcaseTracker: () => ({ track: vi.fn(), flush: vi.fn() }),
}));
vi.mock('@/components/showcase/ask-property-chat', () => ({
  AskPropertyChat: askChat,
}));
vi.mock('@/components/showcase/showcase-lead-bot', () => ({
  ShowcaseLeadBot: () => null,
}));
vi.mock('@/components/showcase/similar-properties', () => ({
  SimilarProperties: () => null,
}));
vi.mock('@/components/showcase/add-to-inventory', () => ({
  AddToInventory: () => null,
  useShowcaseImportViewers: () => ({ offersImport: false }),
}));

import { ShowcaseView } from './showcase-view';

function listing(status: string): Property {
  return {
    id: 'prop-1',
    account_id: 'acct-1',
    title: 'Corner Residential Plot',
    price: 90000000,
    location: 'Basavanagudi, Bengaluru',
    sublocality: 'Basavanagudi',
    city: 'Bengaluru',
    type: 'Residential Land/ Plot',
    status,
    listing_type: 'Sale',
    is_published: true,
    features: [],
    images: [],
    property_code: 'PROP-1767',
    location_guarded: true,
    location_revealed: false,
    private_images_revealed: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  } as unknown as Property;
}

const settings = {
  id: 's1',
  account_id: 'acct-1',
  is_active: true,
  contact_phone: '+919900277111',
} as unknown as ShowcaseSettings;

function renderListing(status: string) {
  const property = listing(status);
  render(
    <ShowcaseView
      properties={[property]}
      settings={settings}
      accountId="acct-1"
      initialPropertyId={property.id}
      disableSavedState
    />
  );
}

function inquiryText(): string {
  const link = screen
    .getAllByRole('link', { name: /whatsapp inquiry/i })[0]
    .getAttribute('href');
  return new URL(link!).searchParams.get('text') ?? '';
}

afterEach(() => {
  cleanup();
  askChat.mockClear();
  localStorage.clear();
});

describe('showcase detail — listing availability', () => {
  it('[PRP-014] tells the enquirer an under-contract listing can still be checked with the owner', () => {
    renderListing('Under Contract');
    const notice = screen.getByRole('status');
    expect(notice.textContent).toMatch(/under contract/i);
    expect(notice.textContent).toMatch(/check with the listing owner/i);
    expect(inquiryText()).toContain(
      'I see it is marked "Under Contract" — could you share its latest status?'
    );
    expect(askChat).not.toHaveBeenCalled();
  });

  it('[PRP-014] explains a sold listing the same way', () => {
    renderListing('Sold');
    expect(screen.getByRole('status').textContent).toMatch(/already sold/i);
    expect(inquiryText()).toContain('marked "Sold"');
  });

  it('[PRP-014] stamps the status in bold across the listing photo', () => {
    renderListing('Under Contract');
    const stamps = screen.getAllByTestId('listing-status-stamp');
    expect(stamps.length).toBeGreaterThan(0);
    for (const stamp of stamps) {
      expect(stamp.textContent).toBe('Under contract');
    }
    expect(screen.getByRole('status').textContent).toMatch(
      /check with the listing owner/i
    );
  });

  it('[PRP-014] keeps the stamp visible on a designed showcase', () => {
    const css = readFileSync(
      resolve(__dirname, 'showcase-designs.css'),
      'utf8'
    ).replace(/\s+/g, ' ');
    const hidden = [...css.matchAll(/([^{}]+)\{[^}]*display: none/g)].map((m) =>
      m[1].trim()
    );
    for (const selector of hidden) {
      if (/\.showcase-listing-image > \.pointer-events-none/.test(selector)) {
        expect(selector).toContain(':not(.showcase-status-stamp)');
      }
    }
    renderListing('Sold');
    for (const stamp of screen.getAllByTestId('listing-status-stamp')) {
      expect(stamp.classList.contains('showcase-status-stamp')).toBe(true);
      for (const el of [stamp, ...stamp.querySelectorAll('*')]) {
        expect(el.className).not.toMatch(/(bg|border|from)-slate-/);
      }
    }
  });

  it('[PRP-014] stamps a sold listing as Sold and a let one as Rented', () => {
    renderListing('Sold');
    expect(screen.getAllByTestId('listing-status-stamp')[0].textContent).toBe(
      'Sold'
    );
    cleanup();
    const rented = { ...listing('Sold'), listing_type: 'Rent' } as Property;
    render(
      <ShowcaseView
        properties={[rented]}
        settings={settings}
        accountId="acct-1"
        initialPropertyId={rented.id}
        disableSavedState
      />
    );
    expect(screen.getAllByTestId('listing-status-stamp')[0].textContent).toBe(
      'Rented'
    );
  });

  it('[PRP-014] shows no notice for an available listing', async () => {
    renderListing('Available');
    expect(screen.queryByTestId('listing-status-stamp')).toBeNull();
    expect(screen.queryByText(/check with the listing owner/i)).toBeNull();
    expect(inquiryText()).not.toMatch(/latest status/);
    await waitFor(() => expect(askChat).toHaveBeenCalled());
  });
});

describe('showcase grid — under-contract listings', () => {
  it('[PRP-016] lists an under-contract listing after the available ones, badged and not shortlistable', () => {
    const underContract = {
      ...listing('Under Contract'),
      id: 'prop-uc',
      title: 'Contracted Plot',
      property_code: 'PROP-2',
      created_at: '2026-03-01T00:00:00Z',
    } as Property;
    const available = {
      ...listing('Available'),
      id: 'prop-av',
      title: 'Open Plot',
      property_code: 'PROP-1',
      created_at: '2026-01-01T00:00:00Z',
    } as Property;
    render(
      <ShowcaseView
        properties={[underContract, available]}
        settings={settings}
        accountId="acct-1"
        disableSavedState
      />
    );
    const titles = screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(titles.indexOf('Open Plot')).toBeLessThan(
      titles.indexOf('Contracted Plot')
    );
    expect(screen.getByText('Under contract')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Shortlist Contracted Plot' })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Shortlist Open Plot' })
    ).toBeTruthy();
  });
});

describe('showcase shortlist — under-contract listings', () => {
  it('[PRP-016] drops a saved shortlist entry once the listing goes under contract', () => {
    localStorage.setItem(
      'showcase_shortlist:acct-1',
      JSON.stringify(['prop-uc', 'prop-av'])
    );
    render(
      <ShowcaseView
        properties={[
          {
            ...listing('Under Contract'),
            id: 'prop-uc',
            title: 'Contracted Plot',
          } as Property,
          {
            ...listing('Available'),
            id: 'prop-av',
            title: 'Open Plot',
          } as Property,
        ]}
        settings={settings}
        accountId="acct-1"
        disableSavedState
      />
    );
    expect(screen.getByText('1 shortlisted')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Shortlist Open Plot' })
        .getAttribute('aria-pressed')
    ).toBe('true');
  });
});
