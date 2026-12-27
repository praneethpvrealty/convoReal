// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import type { Property, ShowcaseSettings } from '@/types';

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

const observers = new Set<FakeIntersectionObserver>();

class FakeIntersectionObserver {
  targets = new Set<Element>();
  constructor(private callback: IntersectionObserverCallback) {
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
  reach(target: Element) {
    this.callback(
      [{ isIntersecting: true, target } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver
    );
  }
}

function scrollToGridEnd() {
  const sentinel = screen.getByText('Show more listings').parentElement!;
  const watching = [...observers].filter((o) => o.targets.has(sentinel));
  expect(watching).toHaveLength(1);
  act(() => watching[0].reach(sentinel));
}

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

const properties = Array.from({ length: 60 }, (_, i) => listing(i + 1));
const settings = {
  id: 's1',
  account_id: 'acct-1',
  is_active: true,
} as unknown as ShowcaseSettings;

const view = (
  <ShowcaseView
    properties={properties}
    settings={settings}
    accountId="acct-1"
  />
);
const cards = () => document.querySelectorAll('.showcase-listing-card').length;

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
    )
  );
});

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
  cleanup();
  observers.clear();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('[PRP-096] the showcase grid arrives in batches', () => {
  it('sends only the first batch in the server HTML', () => {
    const html = renderToString(view);
    expect(html.match(/showcase-listing-card /g)).toHaveLength(12);
    expect(html).toContain('Show more listings');
  });

  it('adds batches as the visitor nears the end until every listing shows', () => {
    render(view);
    expect(cards()).toBe(12);
    for (const expected of [24, 36, 48, 60]) {
      scrollToGridEnd();
      expect(cards()).toBe(expected);
    }
    expect(screen.queryByText('Show more listings')).toBeNull();
  });

  it('offers the next batch as a button', () => {
    render(view);
    fireEvent.click(screen.getByText('Show more listings'));
    expect(cards()).toBe(24);
  });

  it('keeps loading on scroll after a round of Quick Picks', () => {
    render(
      <ShowcaseView
        properties={properties}
        settings={settings}
        accountId="acct-1"
        showcaseStyle="deal-floor"
      />
    );
    const mode = (name: string) =>
      fireEvent.click(
        within(screen.getByRole('group', { name: 'Browse mode' })).getByRole(
          'button',
          { name }
        )
      );
    mode('Quick Picks');
    expect(cards()).toBe(0);
    mode('Grid');
    expect(cards()).toBe(12);
    scrollToGridEnd();
    expect(cards()).toBe(24);
  });

  it('searches the whole catalogue, not only the listings on screen', () => {
    render(view);
    expect(screen.queryByText('Listing number 60')).toBeNull();
    fireEvent.change(
      screen.getAllByPlaceholderText(/search/i)[0] as HTMLInputElement,
      { target: { value: 'PROP-60' } }
    );
    expect(screen.getByText('Listing number 60')).toBeTruthy();
  });

  it('opens a shared listing that sits beyond the first batch', () => {
    render(
      <ShowcaseView
        properties={properties}
        settings={settings}
        accountId="acct-1"
        initialPropertyId="p-60"
      />
    );
    expect(screen.getAllByText('Listing number 60').length).toBeGreaterThan(0);
  });
});

describe('[PRP-098] the photo the visitor came for loads first', () => {
  const photos = Array.from(
    { length: 3 },
    (_, i) => `property-images/acct-1/photo-${i}.jpg`
  );
  const withPhotos = properties.map((p) => ({ ...p, images: photos }));
  const dealFloor = (initialPropertyId?: string) =>
    render(
      <ShowcaseView
        properties={withPhotos}
        settings={settings}
        accountId="acct-1"
        showcaseStyle="deal-floor"
        initialPropertyId={initialPropertyId}
      />
    );
  const featuredPhoto = () =>
    document.querySelector<HTMLImageElement>('.df-tile-featured > img')!;

  it('puts the featured photo ahead when the catalogue opens', () => {
    dealFloor();
    expect(featuredPhoto().getAttribute('loading')).toBe('eager');
    expect(featuredPhoto().getAttribute('fetchpriority')).toBe('high');
  });

  const otherPhotosWithSource = () =>
    [...document.querySelectorAll('img')].filter(
      (img) => img !== hero() && img.getAttribute('src')?.includes('photo-')
    ).length;
  const hero = () =>
    document.querySelector<HTMLImageElement>(
      'img.object-contain[fetchpriority="high"]'
    )!;

  describe('on a shared link', () => {
    beforeEach(() => {
      vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(
        false
      );
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    it('holds every other photo until the shared one has loaded', () => {
      dealFloor('p-1');
      expect(hero().getAttribute('src')).toContain('photo-0');
      expect(featuredPhoto().getAttribute('loading')).toBe('lazy');
      expect(otherPhotosWithSource()).toBe(0);
      fireEvent.load(hero());
      expect(otherPhotosWithSource()).toBeGreaterThan(photos.length);
    });

    it('stops holding when the shared photo and its original both fail', () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co');
      dealFloor('p-1');
      expect(hero().hasAttribute('srcset')).toBe(true);
      fireEvent.error(hero());
      expect(hero().hasAttribute('srcset')).toBe(false);
      expect(otherPhotosWithSource()).toBe(0);
      fireEvent.error(hero());
      expect(otherPhotosWithSource()).toBeGreaterThan(photos.length);
    });

    it('never holds behind a gate that shows no gallery', () => {
      render(
        <ShowcaseView
          properties={withPhotos.map((p) =>
            p.id === 'p-1' ? { ...p, teaser_gated: true } : p
          )}
          settings={settings}
          accountId="acct-1"
          showcaseStyle="deal-floor"
          initialPropertyId="p-1"
        />
      );
      expect(hero()).toBeNull();
      expect(otherPhotosWithSource()).toBeGreaterThan(photos.length);
    });

    it('stops holding when the visitor closes the listing', () => {
      dealFloor('p-1');
      fireEvent.click(
        document.querySelector('button.absolute.top-3.right-3.z-10')!
      );
      expect(hero()).toBeNull();
      expect(otherPhotosWithSource()).toBeGreaterThan(0);
    });
  });

  it('does not wait for a photo that finished before hydration', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(
      true
    );
    dealFloor('p-1');
    expect(otherPhotosWithSource()).toBeGreaterThan(photos.length);
    vi.restoreAllMocks();
  });
});

describe('[PRP-097] the showcase bundle', () => {
  it('keeps the whole icon library behind the services section', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/showcase/showcase-view.tsx'),
      'utf8'
    );
    expect(source).not.toMatch(/^import .*services-section/m);
    expect(source).not.toMatch(/^import \* as \w+ from 'lucide-react'/m);
    expect(source).toContain(
      "import('@/components/showcase/services-section')"
    );
  });
});
