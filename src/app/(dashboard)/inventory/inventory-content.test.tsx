// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import InventoryContent from './inventory-content';

const searchParams = new URLSearchParams();

interface BreakdownRow {
  status: string;
  is_published: boolean;
  agent_referred: boolean;
  listings: number | string;
}

interface AttentionRow {
  agent_referred: boolean;
  listings: number | string;
  no_photos: number | string;
  no_price: number | string;
  no_pin: number | string;
}

let breakdownRows: BreakdownRow[] = [];
let attentionRows: AttentionRow[] = [];

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => searchParams,
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    accountId: 'acct-search-test',
  }),
}));

vi.mock('@/hooks/useCan', () => ({
  useCan: () => true,
}));

vi.mock('@/hooks/useLocale', () => ({
  useT: () => (key: string) => key,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: (name: string) => ({
      then: <T,>(onfulfilled: (value: unknown) => T | PromiseLike<T>) =>
        Promise.resolve(
          name === 'inventory_overview'
            ? {
                data: {
                  stats: {
                    total: 0,
                    published: 0,
                    available: 0,
                    sold_or_contract: 0,
                    pending_review: 0,
                    active_total: 0,
                    direct: 0,
                    agent_referred: 0,
                  },
                  attention: attentionRows,
                  source_breakdown: breakdownRows,
                },
                error: null,
              }
            : { data: null, error: null }
        ).then(onfulfilled),
      maybeSingle: async () => ({
        data: {
          total: 0,
          published: 0,
          available: 0,
          sold_or_contract: 0,
          pending_review: 0,
          active_total: 0,
          direct: 0,
          agent_referred: 0,
        },
      }),
    }),
    from: (table: string) => {
      if (table === 'showcase_settings') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null }),
            }),
          }),
        };
      }
      if (table === 'property_portal_listings') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: async () => ({ data: [] }),
              }),
            }),
          }),
        };
      }
      if (table === 'contacts') {
        return {
          select: () => ({
            eq: async () => ({ data: [], error: null }),
          }),
        };
      }
      return {
        select: () => ({
          eq: async () => ({ data: [], error: null }),
        }),
      };
    },
  }),
}));

vi.mock('@/components/inventory/portal-drift-panel', () => ({
  PortalDriftPanel: () => null,
}));

vi.mock('@/components/ui/locality-autocomplete', () => ({
  LocalityAutocomplete: () => <div data-testid="locality-autocomplete" />,
}));

vi.mock('@/components/inventory/property-list', () => ({
  PropertyList: ({
    properties,
    emptyState,
    matchCounts,
    onShare,
  }: {
    properties: { id: string }[];
    emptyState?: ReactNode;
    matchCounts?: Record<string, number>;
    onShare?: (property: { id: string }) => void;
  }) =>
    properties.length === 0 && emptyState ? (
      <>{emptyState}</>
    ) : (
      <div
        data-testid="property-list"
        data-match-counts={JSON.stringify(matchCounts ?? null)}
      >
        <button type="button" onClick={() => onShare?.(properties[0])}>
          Share first row
        </button>
      </div>
    ),
}));

vi.mock('@/components/inventory/property-table', () => ({
  PropertyTable: ({
    properties,
    emptyState,
  }: {
    properties: unknown[];
    emptyState?: ReactNode;
  }) =>
    properties.length === 0 && emptyState ? (
      <>{emptyState}</>
    ) : (
      <div data-testid="property-table" />
    ),
}));

vi.mock('@/components/inventory/property-form', () => ({
  PropertyForm: () => null,
}));

vi.mock('@/components/inventory/flyer-creator-dialog', () => ({
  FlyerCreatorDialog: () => null,
}));

vi.mock('@/components/inventory/showcase-share-dialog', () => ({
  ShowcaseShareDialog: () => null,
}));

vi.mock('@/components/inventory/import-shared-dialog', () => ({
  ImportSharedDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="import-shared-dialog" /> : null,
}));

vi.mock('@/components/inventory/property-email-share-dialog', () => ({
  PropertyEmailShareDialog: () => null,
}));

vi.mock('@/components/inventory/property-map-view', () => ({
  PropertyMapView: () => null,
}));

vi.mock('@/components/inventory/portal-post-dialog', () => ({
  PortalPostDialog: ({
    open,
    property,
    onOpenChange,
  }: {
    open: boolean;
    property: { id: string; title: string } | null;
    onOpenChange: (open: boolean) => void;
  }) =>
    open && property ? (
      <div data-testid="portal-post-dialog">
        {property.id}:{property.title}
        <button type="button" onClick={() => onOpenChange(false)}>
          Close portals
        </button>
      </div>
    ) : null,
}));

vi.mock('@/components/inventory/portal-sync-dialog', () => ({
  PortalSyncDialog: () => null,
}));

vi.mock('@/components/inventory/promote-property-dialog', () => ({
  PromotePropertyDialog: () => null,
}));

vi.mock('@/components/inventory/property-share-dialog', () => ({
  PropertyShareDialog: ({
    open,
    property,
    onOpenChange,
    openListingAudience,
  }: {
    open: boolean;
    property: { id: string; title: string } | null;
    onOpenChange: (open: boolean) => void;
    openListingAudience?: boolean;
  }) =>
    open && property ? (
      <div
        data-testid="property-share-dialog"
        data-open-listing-audience={String(Boolean(openListingAudience))}
      >
        {property.id}:{property.title}
        <button type="button" onClick={() => onOpenChange(false)}>
          Close share
        </button>
      </div>
    ) : null,
}));

vi.mock('@/components/inventory/gate-requests-drawer', () => ({
  GateRequestsDrawer: () => null,
}));

vi.mock('@/components/inventory/bulk-tag-bar', () => ({
  BulkTagBar: () => null,
}));

function renderInventory() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <InventoryContent />
    </QueryClientProvider>
  );
}

function mockPropertiesFetch(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/properties/property-1') {
      return {
        ok: true,
        json: async () => ({
          id: 'property-1',
          account_id: 'acct-search-test',
          title: 'Maple Villa',
          status: 'Available',
          listing_type: 'Sell',
          description: 'Corner villa with a garden',
          features: [],
          images: [],
        }),
      };
    }
    if (url.startsWith('/api/properties/match-counts')) {
      return { ok: true, json: async () => ({ data: { 'property-1': 4 } }) };
    }
    if (url === '/api/agents/inventory-sync') {
      return {
        ok: true,
        json: async () => ({ data: { imported: 0, matched: 0 } }),
      };
    }
    if (url.startsWith('/api/properties')) {
      return {
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'property-1',
              account_id: 'acct-search-test',
              title: 'Maple Villa',
              price: 12000000,
              location: 'Bengaluru',
              city: 'Bengaluru',
              type: 'Villa',
              status: 'Available',
              listing_type: 'Sell',
              is_published: true,
              features: [],
              images: [],
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            },
          ],
          pagination: {
            total: 1,
            totalPages: 1,
          },
        }),
      };
    }
    if (url === '/api/properties/gate-stats') {
      return {
        ok: true,
        json: async () => ({ data: {} }),
      };
    }
    return { ok: true, json: async () => ({ data: [] }) };
  });
}

const propertiesCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls
    .map((call) => String(call[0]))
    .filter((url) => url.startsWith('/api/properties?'));

beforeEach(() => {
  breakdownRows = [];
  attentionRows = [];
  searchParams.delete('search');
  searchParams.delete('page');
  searchParams.delete('list');
  searchParams.delete('propertyId');
  searchParams.delete('sharePropertyId');
  searchParams.delete('portalPropertyId');
  searchParams.delete('copilotAction');
  searchParams.delete('shareAudience');
  window.history.replaceState(null, '', '/inventory');
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('inventory search clear controls', () => {
  it('[CPL-026] follows a search link opened while the page is already up', async () => {
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    const page = () => (
      <QueryClientProvider client={client}>
        <InventoryContent />
      </QueryClientProvider>
    );
    const { rerender } = render(page());
    searchParams.set('search', '3 BHK');
    rerender(page());

    const box = screen.getByPlaceholderText(
      'e.g. residential properties > 10 Cr, 3 BHK villa'
    ) as HTMLInputElement;
    expect(box.value).toBe('3 BHK');
    await waitFor(() =>
      expect(
        propertiesCalls(fetchMock).some(
          (url) =>
            new URLSearchParams(url.split('?')[1]).get('search') === '3 BHK'
        )
      ).toBe(true)
    );

    fireEvent.change(box, { target: { value: 'typed since' } });
    searchParams.delete('search');
    searchParams.set('list', 'all');
    rerender(page());
    expect(box.value).toBe('');
  });

  it('clears desktop search input and restores unfiltered results', async () => {
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    vi.stubGlobal('fetch', fetchMock);

    renderInventory();

    const searchInput = screen.getByPlaceholderText(
      'e.g. residential properties > 10 Cr, 3 BHK villa'
    ) as HTMLInputElement;

    fireEvent.change(searchInput, { target: { value: 'Maple' } });
    expect(searchInput.value).toBe('Maple');

    await waitFor(() => {
      const latestWithSearch = propertiesCalls(fetchMock).find((url) => {
        const params = new URLSearchParams(url.split('?')[1]);
        return params.get('search') === 'Maple';
      });
      expect(latestWithSearch).toBeTruthy();
    });

    const clearButton = screen.getByLabelText('Clear inventory search query');
    fireEvent.click(clearButton);

    await waitFor(() => {
      const latestNoSearch = propertiesCalls(fetchMock)
        .slice()
        .reverse()
        .find((url) => {
          const params = new URLSearchParams(url.split('?')[1]);
          return params.get('search') === null;
        });
      expect(latestNoSearch).toBeTruthy();
    });

    expect(searchInput.value).toBe('');
  });

  it('clears mobile search input inside the mobile panel', async () => {
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    vi.stubGlobal('fetch', fetchMock);

    renderInventory();

    fireEvent.click(screen.getByRole('button', { name: 'Search inventory' }));

    const mobileInput = screen.getByPlaceholderText(
      'e.g. residential properties > 10 Cr'
    ) as HTMLInputElement;
    fireEvent.change(mobileInput, { target: { value: 'Villa' } });
    expect(mobileInput.value).toBe('Villa');

    const mobileClearButton = screen.getByLabelText(
      'Clear mobile inventory search query'
    );
    fireEvent.click(mobileClearButton);

    expect(mobileInput.value).toBe('');
  });
});

describe('Copilot property share handoff', () => {
  it('opens the existing share dialog and consumes its action URL on close', async () => {
    searchParams.set('sharePropertyId', 'property-1');
    searchParams.set('copilotAction', '33333333-3333-4333-8333-333333333333');
    window.history.replaceState(
      null,
      '',
      '/inventory?sharePropertyId=property-1&copilotAction=33333333-3333-4333-8333-333333333333'
    );
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    vi.stubGlobal('fetch', fetchMock);

    renderInventory();

    expect(
      (await screen.findByTestId('property-share-dialog')).textContent
    ).toContain('property-1:Maple Villa');

    fireEvent.click(screen.getByRole('button', { name: 'Close share' }));

    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/inventory');
    expect(window.location.search).toBe('');
  });

  it('opens the exact listing-audience selector from a Helper link', async () => {
    searchParams.set('sharePropertyId', 'property-1');
    searchParams.set('shareAudience', '1');
    window.history.replaceState(
      null,
      '',
      '/inventory?sharePropertyId=property-1&shareAudience=1'
    );
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    vi.stubGlobal('fetch', fetchMock);

    renderInventory();

    const dialog = await screen.findByTestId('property-share-dialog');
    expect(dialog.dataset.openListingAudience).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Close share' }));

    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/inventory');
  });
});

describe('portal expiry reminder handoff', () => {
  it('opens the tracked property portal dialog and consumes the URL on close', async () => {
    searchParams.set('portalPropertyId', 'property-1');
    window.history.replaceState(
      null,
      '',
      '/inventory?portalPropertyId=property-1'
    );
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    vi.stubGlobal('fetch', fetchMock);

    renderInventory();

    expect(
      (await screen.findByTestId('portal-post-dialog')).textContent
    ).toContain('property-1:Maple Villa');

    fireEvent.click(screen.getByRole('button', { name: 'Close portals' }));

    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/inventory');
    expect(window.location.search).toBe('');
  });
});

describe('inventory sort and filters', () => {
  it('names the sort in force and sends its field and direction', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await waitFor(() => {
      expect(propertiesCalls(fetchMock).length).toBeGreaterThan(0);
    });
    const trigger = screen.getByLabelText('Sort listings');
    expect(trigger.textContent).toContain('Recently added');
    expect(trigger.textContent).toMatch(/Sort:\s*Recently added/);
    expect(trigger.textContent).not.toContain('created_at');
    const params = new URLSearchParams(
      propertiesCalls(fetchMock).at(-1)!.split('?')[1]
    );
    expect(params.get('sort')).toBe('created_at');
    expect(params.get('order')).toBe('desc');
  });

  it('turns the summary tiles into filters on the same list', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await waitFor(() => {
      expect(propertiesCalls(fetchMock).length).toBeGreaterThan(0);
    });
    const last = () =>
      new URLSearchParams(propertiesCalls(fetchMock).at(-1)!.split('?')[1]);
    expect(last().get('exclude_archived')).toBe('true');

    fireEvent.click(
      screen.getByRole('button', { name: 'Show only available listings' })
    );
    await waitFor(() => {
      expect(last().get('status')).toBe('Available');
    });
    expect(last().get('exclude_archived')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Show only sold or under-contract listings',
      })
    );
    await waitFor(() => {
      expect(last().get('status')).toBe('Sold,Under Contract');
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Show only sold or under-contract listings',
      })
    );
    await waitFor(() => {
      expect(last().get('status')).toBeNull();
    });
    expect(last().get('exclude_archived')).toBe('true');

    fireEvent.click(
      screen.getByRole('button', { name: 'Show only showcased listings' })
    );
    await waitFor(() => {
      expect(last().get('is_published')).toBe('true');
    });
  });

  it('switches between the card grid and the table', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    expect(await screen.findByTestId('property-list')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'inventory.tableView' })
    );
    expect(await screen.findByTestId('property-table')).toBeTruthy();
    expect(screen.queryByTestId('property-list')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'inventory.listView' }));
    expect(await screen.findByTestId('property-list')).toBeTruthy();
  });
});

describe('inventory sort while a location filter is on', () => {
  it('locks the sort to distance and says so', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: (
          success: (pos: {
            coords: { latitude: number; longitude: number };
          }) => void
        ) => success({ coords: { latitude: 12.93, longitude: 77.62 } }),
      },
    });
    renderInventory();
    await waitFor(() => {
      expect(propertiesCalls(fetchMock).length).toBeGreaterThan(0);
    });

    const trigger = screen.getByLabelText('Sort listings');
    expect(trigger.hasAttribute('disabled')).toBe(false);
    fireEvent.click(
      screen.getAllByRole('button', { name: 'inventory.nearMe' })[0]
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Sort listings').textContent).toContain(
        'Nearest first'
      );
    });
    expect(
      screen.getByLabelText('Sort listings').hasAttribute('disabled')
    ).toBe(true);
    await waitFor(() => {
      const [, init] = fetchMock.mock.calls.findLast(
        ([url]) => url === '/api/properties/search'
      )!;
      expect(JSON.parse(init.body).params).toMatchObject({
        near_lat: '12.93',
        near_lng: '77.62',
        fields: 'card',
      });
      expect(init.headers['x-inventory-sync']).toBe('client');
    });
    for (const [url] of fetchMock.mock.calls) {
      expect(String(url)).not.toMatch(/near_l|12\.93|77\.62/);
    }
  });
});

describe('inventory source pills and empty state', () => {
  const pillTexts = () =>
    screen
      .getAllByRole('button', { name: /^(All|Direct|Agent referred) \(\d+\)$/ })
      .map((button) => button.textContent);

  it('[PRP-026] shows active counts on All Listings and archived counts on the Archived tab', async () => {
    breakdownRows = [
      {
        status: 'Available',
        is_published: true,
        agent_referred: false,
        listings: '40',
      },
      {
        status: 'Available',
        is_published: true,
        agent_referred: true,
        listings: 10,
      },
      {
        status: 'Pending Review',
        is_published: false,
        agent_referred: true,
        listings: 1,
      },
      {
        status: 'Archived',
        is_published: false,
        agent_referred: false,
        listings: 3,
      },
    ];
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await waitFor(() => {
      expect(pillTexts()).toContain('All (51)');
    });
    expect(pillTexts()).toContain('Direct (40)');
    expect(pillTexts()).toContain('Agent referred (11)');

    const archivedTab = screen.getByRole('button', { name: /^Archived\s*3$/ });
    fireEvent.click(archivedTab);

    await waitFor(() => {
      expect(pillTexts()).toContain('All (3)');
    });
    expect(pillTexts()).toContain('Direct (3)');
    expect(pillTexts()).toContain('Agent referred (0)');
    expect(archivedTab.textContent).toContain('3');
  });

  it('[PRP-027] explains an empty filtered Archived tab and Clear filters drops listing_source', async () => {
    breakdownRows = [
      {
        status: 'Archived',
        is_published: false,
        agent_referred: false,
        listings: 3,
      },
    ];
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    const base = fetchMock.getMockImplementation() as (
      url: string
    ) => Promise<unknown>;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/properties?')) {
        return {
          ok: true,
          json: async () => ({
            data: [],
            pagination: { total: 0, totalPages: 0 },
          }),
        };
      }
      return base(url);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    fireEvent.click(
      await screen.findByRole('button', { name: /^Archived\s*3$/ })
    );
    fireEvent.click(
      screen.getAllByRole('button', { name: /^Agent referred \(\d+\)$/ })[0]
    );

    const empty = await screen.findByTestId('inventory-empty-state');
    expect(empty.textContent).toContain('No listings match these filters');
    expect(empty.textContent).toContain('Archived');
    expect(empty.textContent).toContain('Agent referred');
    const lastParams = () =>
      new URLSearchParams(propertiesCalls(fetchMock).at(-1)!.split('?')[1]);
    expect(lastParams().get('listing_source')).toBe('agent');

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(() => {
      expect(lastParams().get('listing_source')).toBeNull();
    });
    expect(
      (await screen.findByTestId('inventory-empty-state')).textContent
    ).toContain('Nothing archived');
  });
});

describe('inventory no owner or agent contact filter', () => {
  it('[PRP-090] sends no_owner_contact alongside the party pill and search, and toggles off', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();
    const lastParams = () =>
      new URLSearchParams(propertiesCalls(fetchMock).at(-1)!.split('?')[1]);

    const pill = (
      await screen.findAllByRole('button', { name: 'No owner/agent contact' })
    )[0];
    expect(pill.getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => {
      expect(propertiesCalls(fetchMock).length).toBeGreaterThan(0);
    });
    expect(lastParams().get('no_owner_contact')).toBeNull();

    fireEvent.click(pill);
    await waitFor(() => {
      expect(lastParams().get('no_owner_contact')).toBe('true');
    });
    expect(lastParams().get('listing_source')).toBeNull();
    expect(pill.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(
      screen.getAllByRole('button', { name: /^Direct( \(\d+\))?$/ })[0]
    );
    await waitFor(() => {
      expect(lastParams().get('listing_source')).toBe('owner');
    });
    expect(lastParams().get('no_owner_contact')).toBe('true');

    fireEvent.click(pill);
    await waitFor(() => {
      expect(lastParams().get('no_owner_contact')).toBeNull();
    });
    expect(lastParams().get('listing_source')).toBe('owner');
  });
});

describe('inventory rental income filter', () => {
  it('[PRP-094] sends rental_income_only alongside the party pill, toggles off and is cleared by Clear filters', async () => {
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    const base = fetchMock.getMockImplementation() as (
      url: string
    ) => Promise<unknown>;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/properties?')) {
        return {
          ok: true,
          json: async () => ({
            data: [],
            pagination: { total: 0, totalPages: 0 },
          }),
        };
      }
      return base(url);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();
    const lastParams = () =>
      new URLSearchParams(propertiesCalls(fetchMock).at(-1)!.split('?')[1]);

    const pill = (
      await screen.findAllByRole('button', { name: 'Rental income' })
    )[0];
    expect(pill.getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => {
      expect(propertiesCalls(fetchMock).length).toBeGreaterThan(0);
    });
    expect(lastParams().get('rental_income_only')).toBeNull();

    fireEvent.click(pill);
    await waitFor(() => {
      expect(lastParams().get('rental_income_only')).toBe('true');
    });
    expect(pill.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(
      screen.getAllByRole('button', { name: /^Direct( \(\d+\))?$/ })[0]
    );
    await waitFor(() => {
      expect(lastParams().get('listing_source')).toBe('owner');
    });
    expect(lastParams().get('rental_income_only')).toBe('true');

    fireEvent.click(pill);
    await waitFor(() => {
      expect(lastParams().get('rental_income_only')).toBeNull();
    });
    expect(lastParams().get('listing_source')).toBe('owner');

    fireEvent.click(pill);
    await waitFor(() => {
      expect(lastParams().get('rental_income_only')).toBe('true');
    });
    const empty = await screen.findByTestId('inventory-empty-state');
    expect(empty.textContent).toContain('Rental income');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(lastParams().get('rental_income_only')).toBeNull();
    });
    expect(lastParams().get('listing_source')).toBeNull();
  });
});

describe('inventory needs attention tile', () => {
  const pillTexts = () =>
    screen
      .getAllByRole('button', { name: /^(All|Direct|Agent referred) \(\d+\)$/ })
      .map((button) => button.textContent);
  const attentionTile = () =>
    screen.getByRole('button', {
      name: 'Show only listings that need attention',
    });

  it('[PRP-030] shows the count, filters the list to needs_attention and clears on a second click', async () => {
    breakdownRows = [
      {
        status: 'Available',
        is_published: true,
        agent_referred: false,
        listings: 40,
      },
      {
        status: 'Available',
        is_published: true,
        agent_referred: true,
        listings: 10,
      },
    ];
    attentionRows = [
      {
        agent_referred: false,
        listings: '5',
        no_photos: 3,
        no_price: 1,
        no_pin: 2,
      },
      {
        agent_referred: true,
        listings: 2,
        no_photos: 1,
        no_price: 0,
        no_pin: 1,
      },
    ];
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await waitFor(() => {
      expect(attentionTile().textContent).toContain('7');
    });
    expect(attentionTile().textContent).toContain('Needs attention');
    expect(screen.queryByText('Filtering list · click to clear')).toBeNull();
    const last = () =>
      new URLSearchParams(propertiesCalls(fetchMock).at(-1)!.split('?')[1]);
    expect(last().get('needs_attention')).toBeNull();
    await waitFor(() => {
      expect(pillTexts()).toContain('All (50)');
    });

    fireEvent.click(attentionTile());

    await waitFor(() => {
      expect(last().get('needs_attention')).toBe('true');
    });
    expect(last().get('exclude_archived')).toBe('true');
    expect(last().get('status')).toBeNull();
    expect(screen.getByText('Filtering list · click to clear')).toBeTruthy();
    await waitFor(() => {
      expect(pillTexts()).toContain('All (7)');
    });
    expect(pillTexts()).toContain('Direct (5)');
    expect(pillTexts()).toContain('Agent referred (2)');

    fireEvent.click(attentionTile());

    await waitFor(() => {
      expect(last().get('needs_attention')).toBeNull();
    });
    expect(screen.queryByText('Filtering list · click to clear')).toBeNull();
    await waitFor(() => {
      expect(pillTexts()).toContain('All (50)');
    });
  });
});

describe('inventory header add menu', () => {
  it('[PRP-031] keeps Add Property and Share Showcase Portal and drops the standalone import buttons', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    expect(screen.getByRole('button', { name: /Add Property/ })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Share Showcase Portal/ })
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'More ways to add listings' })
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Import Owner Leads/i })
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /Portal Sync/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Import Shared/i })).toBeNull();
  });

  it('[PRP-031] lists the four ways to add and opens the shared-link import from the menu', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    expect(screen.queryByTestId('import-shared-dialog')).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'More ways to add listings' })
    );

    for (const name of [
      'Add manually',
      'Import a shared link',
      'Sync from portals',
      'Import owner leads',
    ]) {
      expect(await screen.findByRole('menuitem', { name })).toBeTruthy();
    }

    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Import a shared link' })
    );

    expect(await screen.findByTestId('import-shared-dialog')).toBeTruthy();
  });
});

describe('inventory list load failure', () => {
  it('[UIX-034] shows a retry instead of an empty inventory when the list fails', async () => {
    const fetchMock = vi.fn();
    mockPropertiesFetch(fetchMock);
    const base = fetchMock.getMockImplementation() as (
      url: string
    ) => Promise<unknown>;
    let failing = true;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/properties?') && failing) {
        return { ok: false, json: async () => ({ error: 'boom' }) };
      }
      return base(url);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load your listings.");
    expect(screen.queryByTestId('inventory-empty-state')).toBeNull();

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByTestId('property-list')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('inventory first load', () => {
  it('[PRP-071] asks for card columns and opens a row action on the whole listing', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await screen.findByTestId('property-list');
    const listUrl = propertiesCalls(fetchMock)[0];
    expect(new URLSearchParams(listUrl.split('?')[1]).get('fields')).toBe(
      'card'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share first row' }));

    const dialog = await screen.findByTestId('property-share-dialog');
    expect(dialog.textContent).toContain('property-1:Maple Villa');
    expect(
      fetchMock.mock.calls.some(
        (call) => String(call[0]) === '/api/properties/property-1'
      )
    ).toBe(true);
  });

  it('[PRP-071] does not open a row action on a listing it could not load', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    const base = fetchMock.getMockImplementation() as (
      url: string
    ) => Promise<unknown>;
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/properties/property-1'
        ? { ok: false, json: async () => ({ error: 'boom' }) }
        : base(url)
    );
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await screen.findByTestId('property-list');
    fireEvent.click(screen.getByRole('button', { name: 'Share first row' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (call) => String(call[0]) === '/api/properties/property-1'
        )
      ).toBe(true)
    );
    expect(screen.queryByTestId('property-share-dialog')).toBeNull();
  });

  it('[PRP-072] runs the source sync beside the list and reloads only when it imported', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    const base = fetchMock.getMockImplementation() as (
      url: string
    ) => Promise<unknown>;
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/agents/inventory-sync'
        ? {
            ok: true,
            json: async () => ({ data: { imported: 2, matched: 2 } }),
          }
        : base(url)
    );
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await screen.findByTestId('property-list');
    const listCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).startsWith('/api/properties?')
    )!;
    expect(listCall[1]).toEqual({ headers: { 'x-inventory-sync': 'client' } });
    const syncCalls = fetchMock.mock.calls.filter(
      (call) => String(call[0]) === '/api/agents/inventory-sync'
    );
    expect(syncCalls).toHaveLength(1);
    expect(syncCalls[0][1]).toEqual({ method: 'POST' });
    await waitFor(() =>
      expect(propertiesCalls(fetchMock).length).toBeGreaterThan(1)
    );
  });

  it('[PRP-072] does not reload the list when the sync imported nothing', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await screen.findByTestId('property-list');
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (call) => String(call[0]) === '/api/agents/inventory-sync'
        )
      ).toBe(true)
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(propertiesCalls(fetchMock)).toHaveLength(1);
  });

  it('[PRP-073] shows match counts the server worked out for the listings on screen', async () => {
    const fetchMock = mockPropertiesFetch(vi.fn());
    vi.stubGlobal('fetch', fetchMock);
    renderInventory();

    await waitFor(() =>
      expect(
        screen.getByTestId('property-list').getAttribute('data-match-counts')
      ).toBe(JSON.stringify({ 'property-1': 4 }))
    );
    expect(
      fetchMock.mock.calls.some(
        (call) =>
          String(call[0]) === '/api/properties/match-counts?ids=property-1'
      )
    ).toBe(true);
  });
});
