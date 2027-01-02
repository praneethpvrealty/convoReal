// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { HydratedShowcaseEvent, PulseStats } from '@/lib/pulse/queries';
import { PULSE_FEED_PAGE_SIZE } from '@/lib/pulse/feed-page';
import { PULSE_LISTINGS_HIDDEN_STORAGE_KEY } from '@/lib/pulse/viewed-listings';
import PulseContent from './pulse-content';

const pulse = vi.hoisted(() => ({
  loadPulseStats: vi.fn(),
  loadPulseFeed: vi.fn(),
  loadPulseViewedListings: vi.fn(),
  viewersDialog: vi.fn(),
  loadPulseSharedLinks: vi.fn(),
}));

vi.mock('@/lib/pulse/shared-links-queries', () => ({
  loadPulseSharedLinks: pulse.loadPulseSharedLinks,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ accountId: 'acct-1' }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({}),
}));

vi.mock('@/lib/pulse/queries', () => ({
  loadPulseStats: pulse.loadPulseStats,
  loadPulseFeed: pulse.loadPulseFeed,
  loadPulseViewedListings: pulse.loadPulseViewedListings,
}));

vi.mock('@/components/pulse/enquiries-panel', () => ({
  EnquiriesPanel: () => <p>Enquiries list</p>,
}));

vi.mock('@/components/pulse/property-viewers-dialog', () => ({
  PropertyViewersDialog: (props: { propertyId: string | null }) => {
    pulse.viewersDialog(props.propertyId);
    return null;
  },
}));

pulse.loadPulseViewedListings.mockResolvedValue([]);

const stats: PulseStats = {
  totalViews: 42,
  uniqueSessions: 7,
  avgDwellTimeSec: 12,
};

function event(id: string, minute: number): HydratedShowcaseEvent {
  return {
    id,
    account_id: 'acct-1',
    session_key: `${id}-session`,
    event_type: 'open',
    property_id: null,
    contact_id: null,
    metadata: {},
    created_at: new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString(),
    contact: null,
  } as unknown as HydratedShowcaseEvent;
}

function fullPage(prefix: string): HydratedShowcaseEvent[] {
  return Array.from({ length: PULSE_FEED_PAGE_SIZE }, (_, i) =>
    event(`${prefix}${i}`, PULSE_FEED_PAGE_SIZE * 2 - i)
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderPulse(client: QueryClient, view = 'Visitor activity') {
  const result = render(
    <QueryClientProvider client={client}>
      <PulseContent />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('tab', { name: view }));
  return result;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  pulse.loadPulseStats.mockReset();
  pulse.loadPulseFeed.mockReset();
  pulse.loadPulseViewedListings.mockReset();
  pulse.loadPulseViewedListings.mockResolvedValue([]);
  pulse.viewersDialog.mockReset();
  pulse.loadPulseSharedLinks.mockReset();
});

describe('[PLS-024] Pulse opens on Enquiries & requests', () => {
  it('lists it first and shows it without waiting for the visitor statistics', () => {
    render(
      <QueryClientProvider client={newClient()}>
        <PulseContent />
      </QueryClientProvider>
    );
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0].textContent).toBe('Enquiries & requests');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Enquiries list')).toBeTruthy();
    expect(pulse.loadPulseStats).not.toHaveBeenCalled();
  });
});

describe('Showcase Pulse tab loading', () => {
  it('renders the heading at once and a skeleton only in the body while loading', async () => {
    const statsLoad = deferred<PulseStats>();
    pulse.loadPulseStats.mockReturnValueOnce(statsLoad.promise);
    pulse.loadPulseFeed.mockResolvedValueOnce([]);

    renderPulse(newClient());

    expect(
      screen.getByRole('heading', { level: 1, name: 'Showcase Pulse' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Refresh Stats/ })).toBeTruthy();
    expect(
      screen.getByRole('status', { name: 'Loading Showcase Pulse' })
    ).toBeTruthy();
    expect(screen.queryByText(/Reading the pulse/)).toBeNull();

    statsLoad.resolve(stats);

    expect(await screen.findByText('42')).toBeTruthy();
    expect(
      screen.queryByRole('status', { name: 'Loading Showcase Pulse' })
    ).toBeNull();
  });

  it('renders from cache without refetching when the tab is reopened', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    const client = newClient();

    const first = renderPulse(client);
    await screen.findByText('42');
    first.unmount();

    renderPulse(client);

    expect(screen.getByText('42')).toBeTruthy();
    expect(
      screen.queryByRole('status', { name: 'Loading Showcase Pulse' })
    ).toBeNull();
    expect(pulse.loadPulseStats).toHaveBeenCalledTimes(1);
    expect(pulse.loadPulseFeed).toHaveBeenCalledTimes(1);
  });

  it('[PLS-001] appends older pages to the cached first page and keeps them across a refresh', async () => {
    const firstPage = fullPage('a');
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValueOnce(firstPage);
    renderPulse(newClient());

    const loadOlder = await screen.findByRole('button', {
      name: /Load older activity/,
    });
    pulse.loadPulseFeed.mockResolvedValueOnce([event('older-1', 0)]);
    fireEvent.click(loadOlder);

    expect(await screen.findByText(/older-1/)).toBeTruthy();
    expect(pulse.loadPulseFeed).toHaveBeenLastCalledWith(
      {},
      {
        createdAt: firstPage[firstPage.length - 1].created_at,
        id: firstPage[firstPage.length - 1].id,
      }
    );
    expect(
      screen.queryByRole('button', { name: /Load older activity/ })
    ).toBeNull();

    pulse.loadPulseFeed.mockResolvedValueOnce(firstPage);
    fireEvent.click(screen.getByRole('button', { name: /Refresh Stats/ }));
    await waitFor(() => expect(pulse.loadPulseFeed).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Refresh Stats/ })
      ).toHaveProperty('disabled', false)
    );
    expect(screen.getByText(/older-1/)).toBeTruthy();
  });
});

describe('[PLS-004] viewed listing actions', () => {
  it('opens the property details from a listing and still opens its viewers', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    pulse.loadPulseViewedListings.mockResolvedValue([
      {
        propertyId: 'prop-1',
        title: 'Corner Plot',
        propertyCode: 'PROP-2577',
        price: 103900000,
        viewsCount: 2,
        uniqueViewsCount: 2,
        lastViewedAt: new Date().toISOString(),
      },
    ]);
    renderPulse(newClient());

    const open = await screen.findByRole('link', { name: 'Open Corner Plot' });
    expect(open.getAttribute('href')).toBe('/inventory?propertyId=prop-1');

    fireEvent.click(
      screen.getByRole('button', { name: 'See viewers of Corner Plot' })
    );
    await waitFor(() =>
      expect(pulse.viewersDialog).toHaveBeenLastCalledWith('prop-1')
    );
  });
});

describe('[PLS-019] viewed listings period', () => {
  it('opens on the last 30 days ranked by unique visitors and reloads for another period', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    renderPulse(newClient());

    const period = await screen.findByRole('group', {
      name: 'Viewed listings period',
    });
    await waitFor(() =>
      expect(pulse.loadPulseViewedListings).toHaveBeenLastCalledWith(
        expect.anything(),
        'acct-1',
        'visitors_desc',
        '30d'
      )
    );
    expect(
      within(period)
        .getByRole('button', { name: '30 days' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      await screen.findByText('No properties viewed in the last 30 days.')
    ).toBeTruthy();

    fireEvent.click(within(period).getByRole('button', { name: 'All time' }));

    await waitFor(() =>
      expect(pulse.loadPulseViewedListings).toHaveBeenLastCalledWith(
        expect.anything(),
        'acct-1',
        'visitors_desc',
        'all'
      )
    );
  });

  it('leads each row with the count the list is ranked by', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    pulse.loadPulseViewedListings.mockResolvedValue([
      {
        propertyId: 'prop-1',
        title: 'Corner Plot',
        propertyCode: 'PROP-2577',
        price: 103900000,
        viewsCount: 9,
        uniqueViewsCount: 4,
        lastViewedAt: new Date().toISOString(),
      },
    ]);
    renderPulse(newClient());

    const visitors = await screen.findByText('4 unique visitors');
    expect(
      visitors.compareDocumentPosition(screen.getByText('9 views')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Most views' }));

    await waitFor(() =>
      expect(
        screen
          .getByText('9 views')
          .compareDocumentPosition(screen.getByText('4 unique visitors')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    );
  });
});

describe('[PLS-020] hiding viewed listings', () => {
  it('collapses the panel, remembers the choice and loads no listings while hidden', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    const first = renderPulse(newClient());

    fireEvent.click(
      await screen.findByRole('button', { name: 'Hide viewed listings' })
    );

    expect(
      screen.queryByRole('group', { name: 'Sort viewed listings' })
    ).toBeNull();
    expect(
      screen.queryByRole('group', { name: 'Viewed listings period' })
    ).toBeNull();
    expect(localStorage.getItem(PULSE_LISTINGS_HIDDEN_STORAGE_KEY)).toBe('1');

    first.unmount();
    pulse.loadPulseViewedListings.mockClear();
    renderPulse(newClient());

    const show = await screen.findByRole('button', {
      name: 'Show viewed listings',
    });
    expect(pulse.loadPulseViewedListings).not.toHaveBeenCalled();

    fireEvent.click(show);

    expect(
      await screen.findByRole('group', { name: 'Sort viewed listings' })
    ).toBeTruthy();
    await waitFor(() =>
      expect(pulse.loadPulseViewedListings).toHaveBeenCalledTimes(1)
    );
    expect(localStorage.getItem(PULSE_LISTINGS_HIDDEN_STORAGE_KEY)).toBe('0');
  });
});

describe('[PLS-017] shared links view', () => {
  const share = {
    id: 'share-1',
    created_at: new Date().toISOString(),
    label: '1 commercial property in North Bangalore',
    contact_id: 'c1',
    contact_name: 'Divya Herle',
    contact_phone: null,
    listings_shared: 1,
    opened_by_recipient: true,
    visitors: 1,
    other_visitors: 0,
    opens: 2,
    dwell_ms: 200_000,
    first_opened_at: new Date().toISOString(),
    last_opened_at: new Date().toISOString(),
    known_visitors: [],
    listings: [
      {
        property_id: 'prop-1',
        title: 'Corner Plot',
        property_code: 'PROP-1236',
        views: 2,
        dwell_ms: 200_000,
        photo_opens: 0,
        map_taps: 0,
        whatsapp_taps: 0,
      },
    ],
  };

  it('shows who a list was for, whether they opened it and the time per listing, and refreshes', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    pulse.loadPulseSharedLinks.mockResolvedValue([
      share,
      {
        ...share,
        id: 'share-2',
        label: 'Plots in BTM',
        opened_by_recipient: false,
        visitors: 0,
        opens: 0,
        dwell_ms: 0,
        last_opened_at: null,
        listings: [],
      },
    ]);
    renderPulse(newClient());
    const tab = await screen.findByRole('tab', { name: 'Shared links' });
    expect(pulse.loadPulseSharedLinks).not.toHaveBeenCalled();
    fireEvent.click(tab);

    expect(await screen.findByText(/Opened 2 times/)).toBeTruthy();
    expect(screen.getByText('Not opened yet')).toBeTruthy();
    expect(screen.getByText('3m 20s looking at 1 listing')).toBeTruthy();
    expect(screen.getByText('3m 20s · 2 views')).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: 'Open Divya Herle' })[0]
        .getAttribute('href')
    ).toBe('/contacts?contactId=c1');
    expect(
      screen.getByRole('link', { name: 'Corner Plot' }).getAttribute('href')
    ).toBe('/inventory?propertyId=prop-1');

    fireEvent.click(screen.getByRole('button', { name: /Refresh Stats/ }));
    await waitFor(() =>
      expect(pulse.loadPulseSharedLinks).toHaveBeenCalledTimes(2)
    );
  });

  it('says when the shares could not be loaded', async () => {
    pulse.loadPulseStats.mockResolvedValue(stats);
    pulse.loadPulseFeed.mockResolvedValue([]);
    pulse.loadPulseSharedLinks.mockRejectedValue(new Error('down'));
    renderPulse(newClient());
    fireEvent.click(await screen.findByRole('tab', { name: 'Shared links' }));
    expect(
      await screen.findByText(/Shared links could not be loaded/)
    ).toBeTruthy();
  });
});
