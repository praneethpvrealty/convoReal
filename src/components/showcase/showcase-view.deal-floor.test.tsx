// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterEach,
  onTestFinished,
} from 'vitest';
import {
  act,
  render,
  cleanup,
  screen,
  fireEvent,
  within,
} from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';
import { featuredProperty } from '@/lib/showcase/deal-floor';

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

function property(overrides: Partial<Property>): Property {
  return {
    id: overrides.id ?? 'p',
    account_id: 'acct-1',
    user_id: null,
    title: 'Listing',
    price: 50_000_000,
    location: `${overrides.sublocality ?? 'Koramangala'}, Bengaluru`,
    sublocality: 'Koramangala',
    city: 'Bengaluru',
    type: 'Villa',
    status: 'Available',
    listing_type: 'Sale',
    is_published: true,
    features: [],
    images: ['property-images/acct-1/img.jpg'],
    location_guarded: true,
    location_revealed: false,
    private_images_revealed: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  } as Property;
}

const villa = property({
  id: 'villa',
  created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  title: 'North-facing villa in Kasavanahalli',
  price: 67_900_000,
  property_code: 'CR-101',
  type: 'Villa',
  sublocality: 'Kasavanahalli',
});
const plot = property({
  id: 'plot',
  title: 'East-facing plot in Vijaya Bank Layout',
  price: 60_000_000,
  property_code: 'CR-102',
  type: 'Residential Land/ Plot',
  sublocality: 'Vijaya Bank Layout',
  images: [],
  dimensions: '60x40',
  land_area: 2400,
  land_area_unit: 'Sq.Ft.',
  facing_direction: 'East',
  road_width: 40,
  road_width_unit: 'ft',
});
const building = property({
  id: 'building',
  title: 'Commercial building with bank tenant',
  price: 320_000_000,
  property_code: 'CR-103',
  type: 'Commercial Building',
  sublocality: 'Domlur',
});
const rental = property({
  id: 'rental',
  title: 'Furnished 2 BHK',
  price: 0,
  listing_type: 'Rent',
  rent_per_month: 150_000,
  property_code: 'CR-104',
  type: 'Flat/ Apartment',
});

const settings = {
  id: 's1',
  account_id: 'acct-1',
  is_active: true,
  contact_phone: '+919900277111',
} as unknown as ShowcaseSettings;

function renderDealFloor(
  style: 'deal-floor' | 'quiet-luxury' = 'deal-floor',
  disableSavedState = true,
  profile: Partial<ShowcaseSettings> = {}
) {
  window.history.replaceState({}, '', '/');
  render(
    <ShowcaseView
      properties={[villa, plot, building, rental]}
      settings={{ ...settings, ...profile }}
      accountId="acct-1"
      siteName="Aryavarta Ventures"
      showcaseStyle={style}
      designFontClassName="df-fonts"
      disableSavedState={disableSavedState}
    />
  );
}

function renderDealFloorAt(url: string, profile: Partial<ShowcaseSettings>) {
  window.history.replaceState({}, '', url);
  render(
    <ShowcaseView
      properties={[villa, plot, building, rental]}
      settings={{ ...settings, ...profile }}
      accountId="acct-1"
      siteName="Aryavarta Ventures"
      showcaseStyle="deal-floor"
      designFontClassName="df-fonts"
      disableSavedState
    />
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function pickLocality(option: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Locality' }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

function pick(blank: string, option: string) {
  const trigger = screen.getByRole('combobox', { name: blank });
  fireEvent.pointerDown(trigger);
  fireEvent.click(trigger);
  const item = screen.getByRole('option', { name: option });
  fireEvent.pointerDown(item);
  fireEvent.pointerUp(item);
  fireEvent.click(item);
}

describe('Deal Floor showcase design [PRP-020]', () => {
  it('is only drawn for the deal-floor style', () => {
    renderDealFloor('quiet-luxury');
    expect(
      screen.queryByRole('combobox', { name: 'Property kind' })
    ).toBeNull();
    expect(screen.queryByRole('group', { name: 'Browse mode' })).toBeNull();
    expect(screen.getByText('No Photos Available')).toBeTruthy();
  });

  it('ignores a saved Deal Floor family key when another design restores it', () => {
    localStorage.setItem(
      'showcase_state',
      JSON.stringify({
        timestamp: Date.now(),
        selectedType: 'kind:houses',
        selectedLocations: [],
      })
    );
    renderDealFloor('quiet-luxury', false);
    const grid = within(screen.getByLabelText('Property listings'));
    expect(grid.getByText(villa.title)).toBeTruthy();
    expect(grid.getByText(plot.title)).toBeTruthy();
    expect(grid.getByText(building.title)).toBeTruthy();
  });

  it('renders the fill-in-the-blank hero, kind tiles with counts and the font class', () => {
    renderDealFloor();
    const surface = document.querySelector('.showcase-surface');
    expect(surface?.getAttribute('data-showcase-design')).toBe('deal-floor');
    expect(surface?.className).toContain('df-fonts');

    expect(
      screen.getByRole('combobox', { name: 'Property kind' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Locality' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Budget' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /See 4 matches/ })).toBeTruthy();

    const kinds = within(
      screen.getByRole('region', { name: 'Browse by kind' })
    );
    expect(kinds.getByRole('button', { name: /^4\s*All$/ })).toBeTruthy();
    expect(
      kinds.getByRole('button', { name: /^1\s*Houses & villas$/ })
    ).toBeTruthy();
    expect(
      kinds.getByRole('button', { name: /^1\s*Residential plots$/ })
    ).toBeTruthy();
    expect(kinds.getByRole('button', { name: /^1\s*Flats$/ })).toBeTruthy();
  });

  it('drives the catalogue from the hero blanks: kind, locality and budget narrow the same grid', () => {
    renderDealFloor();
    const grid = () => within(screen.getByLabelText('Property listings'));

    pick('Property kind', 'houses & villas');
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    expect(grid().getByText(villa.title)).toBeTruthy();
    expect(grid().queryByText(plot.title)).toBeNull();

    pick('Property kind', 'any property');
    pick('Budget', 'under ₹8 Cr');
    expect(screen.getByRole('button', { name: /See 3 matches/ })).toBeTruthy();
    expect(grid().queryByText(building.title)).toBeNull();
    expect(grid().getByText(rental.title)).toBeTruthy();
    expect(grid().getByText(plot.title)).toBeTruthy();

    pickLocality('Kasavanahalli');
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    expect(grid().getByText(villa.title)).toBeTruthy();
  });

  it('filters the Locality blank as the visitor types and offers a nearby search for an unlisted place', () => {
    renderDealFloor();
    fireEvent.click(screen.getByRole('button', { name: 'Locality' }));
    const search = screen.getByRole('combobox', { name: 'Search localities' });
    fireEvent.change(search, { target: { value: 'kasa' } });
    const list = within(screen.getByRole('listbox', { name: 'Localities' }));
    expect(list.getByRole('option', { name: 'Kasavanahalli' })).toBeTruthy();
    expect(list.queryByRole('option', { name: 'Domlur' })).toBeNull();

    fireEvent.change(search, { target: { value: 'Hebbal' } });
    expect(
      list.getByRole('option', { name: 'Search near “Hebbal”' })
    ).toBeTruthy();
    expect(screen.getByText(/No listed locality matches/)).toBeTruthy();

    fireEvent.change(search, { target: { value: 'domlur' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(
      screen.getByRole('button', { name: 'Locality' }).textContent
    ).toContain('Domlur');
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
  });

  it('offers a listed locality together with everything within 5 km', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation();
    const nearUrls: string[] = [];
    vi.mocked(fetch).mockImplementation(((url: string) => {
      if (String(url).startsWith('/api/public/properties/near?')) {
        nearUrls.push(String(url));
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: {
                label: 'Kasava',
                results: [
                  { id: villa.id, tier: 'exact', distance_km: 0 },
                  { id: plot.id, tier: 'nearby', distance_km: 3 },
                ],
              },
            }),
        } as Response);
      }
      return defaultFetch!(url);
    }) as typeof fetch);
    onTestFinished(() => {
      vi.mocked(fetch).mockImplementation(defaultFetch!);
    });
    renderDealFloor();

    fireEvent.click(screen.getByRole('button', { name: 'Locality' }));
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Search localities' }),
      { target: { value: 'kasa' } }
    );
    expect(
      screen.getByRole('option', { name: 'Kasavanahalli & nearby' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: 'Kasavanahalli' }));

    fireEvent.click(
      screen.getByRole('button', { name: 'Include places near Kasavanahalli' })
    );
    expect(
      await screen.findByRole('button', {
        name: 'Remove Near Kasavanahalli · 5 km',
      })
    ).toBeTruthy();
    expect(new URL(nearUrls[0], 'http://x').searchParams.get('q')).toBe(
      'Kasavanahalli'
    );
    expect(
      screen.getByRole('button', { name: 'Locality' }).textContent
    ).toContain('near Kasavanahalli');
    expect(
      await screen.findByRole('button', { name: /See 2 matches/ })
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Listings in Kasavanahalli first, then nearby by distance.'
      )
    ).toBeTruthy();
  });

  it('keeps a locality picked while a nearby search is still running', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation();
    let respond: (value: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation(((url: string) =>
      String(url).startsWith('/api/public/properties/near?')
        ? new Promise<Response>((resolve) => {
            respond = resolve;
          })
        : defaultFetch!(url)) as typeof fetch);
    onTestFinished(() => {
      vi.mocked(fetch).mockImplementation(defaultFetch!);
    });
    renderDealFloor();

    pickLocality('Kasavanahalli');
    fireEvent.click(
      screen.getByRole('button', { name: 'Include places near Kasavanahalli' })
    );
    pickLocality('Domlur');
    await act(async () => {
      respond({
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              label: 'Kasavanahalli',
              results: [{ id: villa.id, tier: 'exact', distance_km: 0 }],
            },
          }),
      } as Response);
    });

    expect(
      screen.getByRole('button', { name: 'Locality' }).textContent
    ).toContain('Domlur');
    expect(
      screen.queryByRole('button', { name: 'Remove Near Kasavanahalli · 5 km' })
    ).toBeNull();
  });

  it('shows why including nearby places failed beside the action', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(((url: string) =>
      String(url).startsWith('/api/public/properties/near?')
        ? Promise.resolve({ ok: false, status: 429 } as Response)
        : defaultFetch!(url)) as typeof fetch);
    onTestFinished(() => {
      vi.mocked(fetch).mockImplementation(defaultFetch!);
    });
    renderDealFloor();

    pickLocality('Kasavanahalli');
    fireEvent.click(
      screen.getByRole('button', { name: 'Include places near Kasavanahalli' })
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many location searches. Try again in a minute.'
    );
  });

  it('draws a plot face from the listing fields instead of "No Photos Available"', () => {
    renderDealFloor();
    expect(screen.queryByText('No Photos Available')).toBeNull();
    const face = screen.getByRole('img', {
      name: '60x40, 2,400 Sq.Ft. · East facing, 40 ft road',
    });
    expect(face).toBeTruthy();
  });

  it("features today's rotation pick and counts localities on the board", () => {
    renderDealFloor();
    const board = within(
      screen.getByRole('region', { name: 'This week on the floor' })
    );
    const featured = board.getByRole('button', { name: /Featured/ });
    const expected = featuredProperty([villa, plot, building, rental]);
    expect(expected).not.toBeNull();
    expect(featured.textContent).toContain(expected?.title);

    const grid = () => within(screen.getByLabelText('Property listings'));
    const newTile = board.getByRole('button', { name: /New this week/ });
    expect(newTile.textContent).toContain('1');
    const thumbs = newTile.querySelectorAll('[data-new-previews] img');
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0].getAttribute('src')).toContain(
      'property-images/acct-1/img.jpg'
    );
    fireEvent.click(newTile);
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    expect(grid().queryByText(plot.title)).toBeNull();
    expect(grid().getByText(villa.title)).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove New this week' })
    );
    expect(screen.getByRole('button', { name: /See 4 matches/ })).toBeTruthy();
    expect(board.getByRole('button', { name: '1 in Domlur' })).toBeTruthy();
    expect(board.getByRole('button', { name: '1 Koramangala' })).toBeTruthy();
    expect(
      board.getByRole('button', { name: 'Answer 3 quick questions instead' })
    ).toBeTruthy();

    fireEvent.click(board.getByRole('button', { name: '1 Koramangala' }));
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    expect(
      within(screen.getByLabelText('Property listings')).getByText(rental.title)
    ).toBeTruthy();
  });

  it('plays Quick Picks against the live shortlist and offers the report after three picks', async () => {
    renderDealFloor();
    fireEvent.click(
      screen.getByRole('button', { name: /or play Quick Picks/ })
    );
    await screen.findByRole('region', { name: 'Quick Picks' });
    const deck = () =>
      within(screen.getByRole('region', { name: 'Quick Picks' }));

    expect(deck().getByText('Quick Picks · 1 of 4')).toBeTruthy();
    expect(deck().getByRole('heading', { name: villa.title })).toBeTruthy();

    fireEvent.click(deck().getByRole('button', { name: 'Shortlist' }));
    expect(screen.getByText('1 shortlisted')).toBeTruthy();
    expect(deck().getByRole('heading', { name: building.title })).toBeTruthy();

    fireEvent.click(deck().getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText('1 shortlisted')).toBeNull();
    expect(deck().getByRole('heading', { name: villa.title })).toBeTruthy();

    fireEvent.click(deck().getByRole('button', { name: 'Shortlist' }));
    fireEvent.click(deck().getByRole('button', { name: 'Shortlist' }));
    fireEvent.click(
      deck().getByRole('button', { name: `Skip ${rental.title}` })
    );
    expect(deck().getByRole('heading', { name: plot.title })).toBeTruthy();
    fireEvent.click(deck().getByRole('button', { name: 'Shortlist' }));

    const done = within(
      screen.getByRole('region', { name: 'Quick Picks round complete' })
    );
    expect(done.getByText('You lean towards houses & villas.')).toBeTruthy();
    expect(screen.getByText('3 shortlisted')).toBeTruthy();

    fireEvent.click(
      done.getByRole('button', { name: /Send my 3 picks on WhatsApp/ })
    );
    expect(screen.getByRole('dialog', { name: 'Your shortlist' })).toBeTruthy();
  });

  it("keeps an earlier round's shortlist when a replayed pick is undone", async () => {
    localStorage.setItem(
      'showcase_shortlist:acct-1',
      JSON.stringify([villa.id])
    );
    renderDealFloor();
    expect(screen.getByText('1 shortlisted')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: /or play Quick Picks/ })
    );
    await screen.findByRole('region', { name: 'Quick Picks' });
    const deck = () =>
      within(screen.getByRole('region', { name: 'Quick Picks' }));

    expect(deck().getByText('Quick Picks · 1 of 3')).toBeTruthy();
    fireEvent.click(deck().getByRole('button', { name: 'Shortlist' }));
    expect(screen.getByText('2 shortlisted')).toBeTruthy();
    fireEvent.click(
      deck().getByRole('button', { name: `Skip ${rental.title}` })
    );
    fireEvent.click(deck().getByRole('button', { name: `Skip ${plot.title}` }));
    const done = within(
      screen.getByRole('region', { name: 'Quick Picks round complete' })
    );

    fireEvent.click(done.getByRole('button', { name: 'Play the round again' }));
    expect(deck().getByRole('heading', { name: building.title })).toBeTruthy();
    fireEvent.click(deck().getByRole('button', { name: 'Shortlist' }));
    expect(screen.getByText('2 shortlisted')).toBeTruthy();
    fireEvent.click(deck().getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('2 shortlisted')).toBeTruthy();
    expect(deck().getByRole('heading', { name: building.title })).toBeTruthy();
  });
  it('replaces the shared filter bar with one refine row, only under Deal Floor', () => {
    renderDealFloor('quiet-luxury');
    expect(screen.getByPlaceholderText(/Search properties/)).toBeTruthy();
    expect(screen.getByLabelText('Search locations')).toBeTruthy();
    cleanup();

    renderDealFloor();
    expect(screen.queryByPlaceholderText(/Search properties/)).toBeNull();
    expect(screen.queryByLabelText('Search locations')).toBeNull();
    const refine = within(
      screen.getByRole('group', { name: 'Refine listings' })
    );
    expect(refine.getByRole('combobox', { name: 'Deal type' })).toBeTruthy();
    expect(refine.getByRole('combobox', { name: 'Bedrooms' })).toBeTruthy();
    expect(refine.getByRole('combobox', { name: 'Sort' })).toBeTruthy();
    expect(refine.getByRole('button', { name: /Near a place/ })).toBeTruthy();

    expect(
      refine.getByRole('combobox', { name: 'Deal type' }).textContent
    ).toContain('Any deal type');
    pick('Deal type', 'For rent');
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    expect(
      within(screen.getByLabelText('Property listings')).getByText(rental.title)
    ).toBeTruthy();
  });

  it('shows a restored search term as a removable chip so the match count explains itself', () => {
    localStorage.setItem(
      'showcase_state',
      JSON.stringify({
        timestamp: Date.now(),
        searchQuery: 'Commercial',
        selectedLocations: [],
      })
    );
    renderDealFloor('deal-floor', false);
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    const chip = screen.getByRole('button', { name: 'Remove “Commercial”' });
    fireEvent.click(chip);
    expect(screen.getByRole('button', { name: /See 4 matches/ })).toBeTruthy();
    expect(screen.queryByLabelText('Active filters')).toBeNull();
  });

  it('searches near a place that no listing names from the Locality blank', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(((url: string) =>
      String(url).startsWith('/api/public/properties/near?')
        ? Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                data: {
                  label: 'Hebbal',
                  results: [{ id: villa.id, tier: 'nearby', distance_km: 2.5 }],
                },
              }),
          } as Response)
        : defaultFetch!(url)) as typeof fetch);
    onTestFinished(() => {
      vi.mocked(fetch).mockImplementation(defaultFetch!);
    });
    renderDealFloor();
    pickLocality('a place not listed…');
    const input = await screen.findByLabelText('Search near a place');
    fireEvent.change(input, { target: { value: 'Hebbal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(
      await screen.findByRole('button', { name: 'Remove Near Hebbal · 5 km' })
    ).toBeTruthy();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) =>
          String(url).startsWith('/api/public/properties/near?')
        )
    ).toBe(true);
    expect(
      await screen.findByRole('button', { name: /See 1 match$/ })
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Locality' }).textContent
    ).toContain('near Hebbal');
    expect(
      screen.getByText('No listings in Hebbal, so these are the nearest.')
    ).toBeTruthy();
  });
});

describe('[PRP-107] the seller strip on the Deal Floor home', () => {
  const strip = () =>
    screen.queryByRole('region', { name: 'Sell your property' });
  const renderHome = (
    props: Partial<React.ComponentProps<typeof ShowcaseView>> = {}
  ) => {
    window.history.replaceState({}, '', '/');
    render(
      <ShowcaseView
        properties={[villa, plot, building, rental]}
        settings={settings}
        accountId="acct-1"
        siteName="Aryavarta Ventures"
        showcaseStyle="deal-floor"
        designFontClassName="df-fonts"
        disableSavedState
        engineWhatsAppPhone="+91 80000 00001"
        takesSellerListings
        {...props}
      />
    );
  };

  it('asks for property to sell before the specialities and opens WhatsApp', () => {
    renderHome();
    const section = strip()!;
    expect(section.textContent).toContain(
      'Do you have property to sell? You can share the details here on WhatsApp and it will be live in no time !!'
    );
    const link = within(section).getByRole('link', {
      name: 'List on WhatsApp',
    });
    expect(link.getAttribute('href')).toMatch(
      /^https:\/\/wa\.me\/918000000001\?text=Hi/
    );
    expect(
      section.compareDocumentPosition(
        screen.getByRole('region', { name: 'Browse by kind' })
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: 'List on WhatsApp' })
    ).toHaveLength(2);
  });

  it.each([
    ['the workspace takes no listings there', { takesSellerListings: false }],
    ['there is no business number', { engineWhatsAppPhone: null }],
    ['the page came through a partner', { referrerPhone: '919800000009' }],
  ])('offers no WhatsApp listing when %s', (_label, props) => {
    renderHome(props);
    expect(strip()).toBeNull();
    expect(screen.queryByRole('link', { name: 'List on WhatsApp' })).toBeNull();
  });

  it('leaves the strip off a seller page', () => {
    renderHome({ sellerPageSlug: 'asha-rao' });
    expect(strip()).toBeNull();
  });
});

describe('[PRP-106] Deal Floor introduction and specialities', () => {
  const profile = {
    public_business_description:
      'Land and income property specialists in Bengaluru.',
    public_property_expertise: ['Residential villas', 'Warehouses'],
  };

  it('introduces the business above the search and lists its specialities with counts', () => {
    renderDealFloor('deal-floor', true, profile);
    const hero = within(
      screen.getByRole('region', { name: 'Find a property' })
    );
    expect(
      hero.getByText('Land and income property specialists in Bengaluru.')
    ).toBeTruthy();
    const section = within(
      screen.getByRole('region', { name: 'Start with what we know best' })
    );
    expect(
      section.getByRole('button', { name: /1\s*listing\s*Residential villas/ })
    ).toBeTruthy();
    expect(section.queryByRole('button', { name: /Warehouses/ })).toBeNull();
  });

  it('shows the listings a speciality counted, whatever was chosen before, and lets go on a second tap', () => {
    renderDealFloor('deal-floor', true, profile);
    pick('Property kind', 'commercial buildings');
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    const card = screen.getByRole('button', { name: /Residential villas/ });
    fireEvent.click(card);
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /See 1 match$/ })).toBeTruthy();
    const grid = within(screen.getByLabelText('Property listings'));
    expect(grid.getByText(villa.title)).toBeTruthy();
    expect(grid.queryByText(building.title)).toBeNull();
    fireEvent.click(card);
    expect(card.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: /See 4 matches/ })).toBeTruthy();
  });

  it('adds nothing for a workspace that has written neither', () => {
    renderDealFloor();
    expect(
      screen.queryByRole('region', { name: 'Start with what we know best' })
    ).toBeNull();
    expect(document.querySelector('.df-hero-intro')).toBeNull();
  });

  it('adds nothing on a seller page', () => {
    window.history.replaceState({}, '', '/');
    render(
      <ShowcaseView
        properties={[villa, plot, building, rental]}
        settings={{ ...settings, ...profile }}
        accountId="acct-1"
        siteName="Aryavarta Ventures"
        showcaseStyle="deal-floor"
        designFontClassName="df-fonts"
        sellerPageSlug="asha-rao"
        disableSavedState
      />
    );
    expect(
      screen.getByRole('combobox', { name: 'Property kind' })
    ).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Start with what we know best' })
    ).toBeNull();
    expect(document.querySelector('.df-hero-intro')).toBeNull();
  });

  it('adds nothing on a hand-picked share link', () => {
    window.history.replaceState({}, '', '/');
    render(
      <ShowcaseView
        properties={[villa, plot, building, rental]}
        settings={{ ...settings, ...profile }}
        accountId="acct-1"
        siteName="Aryavarta Ventures"
        showcaseStyle="deal-floor"
        designFontClassName="df-fonts"
        initialIds={['CR-101', 'CR-103']}
        disableSavedState
      />
    );
    expect(
      screen.queryByRole('region', { name: 'Start with what we know best' })
    ).toBeNull();
    expect(document.querySelector('.df-hero-intro')).toBeNull();
    cleanup();

    renderDealFloorAt('/?ids=CR-101,CR-103', profile);
    expect(
      screen.queryByRole('region', { name: 'Start with what we know best' })
    ).toBeNull();
    expect(document.querySelector('.df-hero-intro')).toBeNull();
    window.history.replaceState({}, '', '/');
  });

  it('adds nothing on another design', () => {
    renderDealFloor('quiet-luxury', true, profile);
    expect(
      screen.queryByRole('region', { name: 'Start with what we know best' })
    ).toBeNull();
    expect(document.querySelector('.df-hero-intro')).toBeNull();
  });
});
