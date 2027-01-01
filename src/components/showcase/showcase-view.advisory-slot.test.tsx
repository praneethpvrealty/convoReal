// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';

vi.mock('@/lib/pulse/tracker', () => ({
  createShowcaseTracker: () => ({ track: vi.fn(), flush: vi.fn() }),
}));
vi.mock('@/components/showcase/ask-property-chat', () => ({
  AskPropertyChat: () => null,
}));
vi.mock('@/components/showcase/similar-properties', () => ({
  SimilarProperties: () => null,
}));
vi.mock('@/components/showcase/add-to-inventory', () => ({
  AddToInventory: () => null,
  useShowcaseImportViewers: () => ({ offersImport: false }),
}));

import { ShowcaseView } from './showcase-view';

const property = {
  id: 'prop-1',
  account_id: 'acct-1',
  title: 'Plot in JP Nagar 3rd Phase',
  price: 95000000,
  location: 'JP Nagar, Bengaluru',
  city: 'Bengaluru',
  type: 'Residential Land/ Plot',
  status: 'Available',
  listing_type: 'Sale',
  is_published: true,
  features: [],
  images: [],
  property_code: 'PROP-1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as unknown as Property;

const settings = {
  id: 's1',
  account_id: 'acct-1',
  is_active: true,
  contact_phone: '+919900277111',
} as unknown as ShowcaseSettings;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
    )
  );
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('[PRP-105] advisory block placement', () => {
  it('renders the block inside the showcase surface, above the copyright footer', () => {
    render(
      <ShowcaseView
        properties={[property]}
        settings={settings}
        accountId="acct-1"
        siteName="Acme Realty"
        showcaseStyle="deal-floor"
        disableSavedState
        beforeFooter={<section data-testid="advisory">Advisory</section>}
      />
    );
    const surface = document.querySelector('.showcase-surface') as HTMLElement;
    const advisory = surface.querySelector('[data-testid="advisory"]');
    const footer = surface.querySelector('footer') as HTMLElement;
    expect(advisory).not.toBeNull();
    expect(footer.textContent).toContain('Powered by ConvoReal');
    expect(
      advisory!.compareDocumentPosition(footer) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(footer.className).not.toContain('mt-16');
  });

  it('keeps the footer spacing when there is no block', () => {
    render(
      <ShowcaseView
        properties={[property]}
        settings={settings}
        accountId="acct-1"
        siteName="Acme Realty"
        disableSavedState
      />
    );
    expect(document.querySelector('footer')!.className).toContain('mt-16');
  });
});
