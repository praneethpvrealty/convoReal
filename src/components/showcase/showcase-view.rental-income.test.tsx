// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
    )
  );
});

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
  useShowcaseImportViewers: () => ({ offersImport: false }),
}));

import { ShowcaseView } from './showcase-view';

function listing(id: string, title: string, extra: Partial<Property>) {
  return {
    id,
    account_id: 'acct-1',
    title,
    price: 90000000,
    location: 'Jayanagar, Bengaluru',
    sublocality: 'Jayanagar',
    city: 'Bengaluru',
    type: 'Commercial Building',
    status: 'Available',
    listing_type: 'Sale',
    is_published: true,
    features: [],
    images: [],
    property_code: id.toUpperCase(),
    location_guarded: false,
    location_revealed: true,
    private_images_revealed: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...extra,
  } as unknown as Property;
}

const leased = listing('p-leased', 'Leased Office Tower', {
  rental_income: 250000,
  earns_rent: true,
});
const rentRoll = listing('p-roll', 'Tenanted Corner Building', {
  rental_income: null,
  roi: null,
  earns_rent: true,
});
const vacant = listing('p-vacant', 'Vacant Lake Villa', {
  type: 'Villa',
  rental_income: null,
  roi: null,
  earns_rent: false,
});

const settings = {
  id: 's1',
  account_id: 'acct-1',
  is_active: true,
  contact_phone: '+919900277111',
} as unknown as ShowcaseSettings;

function renderShowcase(properties: Property[], showcaseStyle?: 'deal-floor') {
  window.history.replaceState({}, '', '/');
  render(
    <ShowcaseView
      properties={properties}
      settings={settings}
      accountId="acct-1"
      showcaseStyle={showcaseStyle}
      designFontClassName={showcaseStyle ? 'df-fonts' : undefined}
      disableSavedState
    />
  );
}

const shown = (title: string) => screen.queryAllByText(title).length > 0;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('public showcase rental income toggle', () => {
  it('[PRP-094] narrows the catalog to listings that earn rent, rent roll included', () => {
    renderShowcase([leased, rentRoll, vacant]);
    expect(shown('Vacant Lake Villa')).toBe(true);
    const toggle = screen.getByRole('button', { name: 'Rental income' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(shown('Leased Office Tower')).toBe(true);
    expect(shown('Tenanted Corner Building')).toBe(true);
    expect(shown('Vacant Lake Villa')).toBe(false);
    fireEvent.click(toggle);
    expect(shown('Vacant Lake Villa')).toBe(true);
  });

  it('[PRP-094] is not offered when no published listing earns rent', () => {
    renderShowcase([vacant]);
    expect(screen.queryByRole('button', { name: 'Rental income' })).toBeNull();
  });

  it('[PRP-094] works on the Deal Floor design and clears from its chip', () => {
    renderShowcase([leased, rentRoll, vacant], 'deal-floor');
    fireEvent.click(screen.getByRole('button', { name: 'Rental income' }));
    expect(
      screen.getByRole('heading', { name: '2 of 3 listings' })
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Rental income' })
    );
    expect(
      screen.getByRole('heading', { name: 'All 3 listings' })
    ).toBeTruthy();
  });
});
