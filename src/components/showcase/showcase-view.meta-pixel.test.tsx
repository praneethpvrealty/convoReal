// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true, "suppressInsecureJavaScriptEnvironmentWarning": true, "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true, "handleDisabledFileLoadingAsSuccess": true } }

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';
import {
  clearMetaRuntime,
  clickAButton,
  goToAddress,
  restoreTabFromCache,
  runMetaRuntime,
  traverseToAddress,
} from '@/test/fake-meta-pixel-runtime';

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

const SIGNUP_PIXEL = '123456789012345';
const SHOWCASE_PIXEL = '555555555555555';

const property = {
  id: 'prop-1',
  account_id: 'acct-1',
  title: 'Sarjapur JV Land',
  price: 220000000,
  location: 'Sarjapur, Bangalore',
  sublocality: 'Sarjapur',
  city: 'Bangalore',
  type: 'Residential Land/ Plot',
  status: 'Available',
  listing_type: 'Sale',
  is_published: true,
  features: [],
  images: ['property-images/acct-1/img-1.jpg'],
  property_code: 'CR-001',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as unknown as Property;

function settings(metaPixelId: string | null) {
  return {
    id: 's1',
    account_id: 'acct-1',
    is_active: true,
    contact_phone: '+919900277111',
    meta_pixel_id: metaPixelId,
  } as unknown as ShowcaseSettings;
}

async function loadShowcase() {
  vi.resetModules();
  const pixel = await import('@/lib/marketing/meta-pixel');
  const { ShowcaseView } = await import('./showcase-view');
  return { pixel, ShowcaseView };
}

beforeEach(() => {
  clearMetaRuntime();
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('Showcase Meta Pixel [ACC-017]', () => {
  it('reports a showcase opened after sign-up to the showcase pixel alone', async () => {
    const { pixel, ShowcaseView } = await loadShowcase();
    pixel.startMetaPixel(SIGNUP_PIXEL);
    pixel.trackMetaPixel(SIGNUP_PIXEL, 'CompleteRegistration');

    render(
      <ShowcaseView
        properties={[property]}
        settings={settings(SHOWCASE_PIXEL)}
        accountId="acct-1"
        initialPropertyId={property.id}
        disableSavedState
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: /share this property/i })
    );

    expect(runMetaRuntime()).toEqual({
      [SIGNUP_PIXEL]: ['PageView', 'CompleteRegistration'],
      [SHOWCASE_PIXEL]: ['PageView', 'ViewContent', 'ShareProperty'],
    });
  });

  it('reports nothing to the sign-up pixel from a showcase with no pixel of its own', async () => {
    const { pixel, ShowcaseView } = await loadShowcase();
    pixel.startMetaPixel(SIGNUP_PIXEL);

    render(
      <ShowcaseView
        properties={[property]}
        settings={settings(null)}
        accountId="acct-1"
        initialPropertyId={property.id}
        disableSavedState
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: /share this property/i })
    );

    expect(runMetaRuntime()).toEqual({ [SIGNUP_PIXEL]: ['PageView'] });
  });

  it('stops reporting to its pixel once the showcase is closed', async () => {
    const { pixel, ShowcaseView } = await loadShowcase();

    const view = render(
      <ShowcaseView
        properties={[property]}
        settings={settings(SHOWCASE_PIXEL)}
        accountId="acct-1"
        disableSavedState
      />
    );
    view.unmount();
    pixel.trackShowcasePixel('Lead');

    expect(runMetaRuntime()).toEqual({ [SHOWCASE_PIXEL]: ['PageView'] });
  });

  it('never calls the pixel directly, where an event would reach every pixel in the tab', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/showcase/showcase-view.tsx'),
      'utf8'
    );
    expect(source).not.toMatch(/\bfbq\b/);
  });
});

describe('Showcase Meta Pixel inside and after its showcase [ACC-018]', () => {
  function openListing() {
    fireEvent.click(screen.getAllByAltText(property.title)[0]);
  }

  it('reports a page view each time opening or closing a listing changes the address', async () => {
    const { ShowcaseView } = await loadShowcase();
    window.history.replaceState({}, '', '/seller/acme');
    render(
      <ShowcaseView
        properties={[property]}
        settings={settings(SHOWCASE_PIXEL)}
        accountId="acct-1"
        disableSavedState
      />
    );
    const received = runMetaRuntime();

    openListing();
    expect(window.location.search).toBe('?property_id=CR-001');
    fireEvent.click(
      document.querySelector('div.fixed.inset-0.z-50 button') as HTMLElement
    );
    expect(window.location.search).toBe('');

    expect(received).toEqual({
      [SHOWCASE_PIXEL]: [
        'PageView',
        'PageView',
        'ViewContent',
        'SubscribedButtonClick',
        'PageView',
      ],
    });
  });

  it('sends its pixel nothing once it has closed, whatever the tab does next', async () => {
    const { ShowcaseView } = await loadShowcase();
    window.history.replaceState({}, '', '/seller/acme');
    const view = render(
      <ShowcaseView
        properties={[property]}
        settings={settings(SHOWCASE_PIXEL)}
        accountId="acct-1"
        disableSavedState
      />
    );
    const received = runMetaRuntime();
    openListing();

    view.unmount();
    goToAddress('/signup');
    clickAButton();
    goToAddress('/dashboard');
    clickAButton();
    traverseToAddress('/signup');
    traverseToAddress('/seller/acme?property_id=CR-001');
    restoreTabFromCache();

    expect(received).toEqual({
      [SHOWCASE_PIXEL]: ['PageView', 'PageView', 'ViewContent'],
    });
  });

  it('lets the sign-up pixel start after the showcase in the same tab, each hearing only its own page', async () => {
    const { pixel, ShowcaseView } = await loadShowcase();
    window.history.replaceState({}, '', '/seller/acme');
    const view = render(
      <ShowcaseView
        properties={[property]}
        settings={settings(SHOWCASE_PIXEL)}
        accountId="acct-1"
        disableSavedState
      />
    );
    const received = runMetaRuntime();

    view.unmount();
    goToAddress('/signup');
    pixel.startMetaPixel(SIGNUP_PIXEL);
    pixel.trackMetaPixel(SIGNUP_PIXEL, 'CompleteRegistration');
    goToAddress('/dashboard');
    clickAButton();

    expect(received).toEqual({
      [SHOWCASE_PIXEL]: ['PageView'],
      [SIGNUP_PIXEL]: ['PageView', 'CompleteRegistration'],
    });
  });
});
