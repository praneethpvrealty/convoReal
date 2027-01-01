// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: toastMock }));

const db = vi.hoisted(() => ({
  propertiesError: null as { message: string } | null,
}));

function chain(result: () => unknown): unknown {
  const target = function () {};
  const proxy: unknown = new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then') {
        return (
          resolve: (v: unknown) => unknown,
          reject: (e: unknown) => unknown
        ) => Promise.resolve(result()).then(resolve, reject);
      }
      return () => proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) =>
      chain(() =>
        table === 'properties'
          ? db.propertiesError
            ? { data: null, error: db.propertiesError }
            : {
                data: [{ id: 'p1', title: 'Lake View', property_code: 'P1' }],
                error: null,
              }
          : { data: [], error: null }
      ),
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u1' },
    accountId: 'a1',
    profile: { full_name: 'Praneeth', phone: '919900000000' },
  }),
}));

vi.mock('@/hooks/useCan', () => ({ useCan: () => true }));

import { ShowcaseShareDialog } from './showcase-share-dialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  db.propertiesError = null;
});

function renderDialog(
  initialPickedIds?: string[],
  portfolioContact: {
    id: string;
    name: string | null;
    phone: string | null;
  } | null = null
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ShowcaseShareDialog
        open
        onOpenChange={vi.fn()}
        accountId="a1"
        showcaseSettings={null}
        initialPickedIds={initialPickedIds}
        portfolioContact={portfolioContact}
      />
    </QueryClientProvider>
  );
}

describe('[UIX-044] ShowcaseShareDialog surfaces failures', () => {
  it('[UIX-044] says when the listings to share failed to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      )
    );
    db.propertiesError = { message: 'timeout' };
    renderDialog();

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        'Failed to load listings to share'
      )
    );
  });

  it('[UIX-044] says when the share could not be saved on the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          String(url) === '/api/showcase-shares'
            ? { ok: false, json: () => Promise.resolve({ error: 'boom' }) }
            : { ok: true, json: () => Promise.resolve({}) }
        )
      )
    );
    renderDialog(['p1']);

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        'Could not save this share on the server — the link still opens the showcase.'
      )
    );
  });
});

describe('[PRP-085] sharing a project from a contact record', () => {
  const contact = { id: 'c1', name: 'Asha Rao', phone: '919900000001' };

  function stubFetch() {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      )
    );
  }

  it('[PRP-085] offers "A project" for a client and swaps the listing steps for the project picker', async () => {
    stubFetch();
    const view = renderDialog(undefined, contact);
    fireEvent.click(view.getByRole('button', { name: /A project/ }));

    expect(view.getByTestId('project-share-for-contact')).toBeTruthy();
    expect(view.queryByText(/This link will open/)).toBeNull();
    await waitFor(() =>
      expect(
        view.getByRole('button', { name: /Send from business number/ })
      ).toBeTruthy()
    );
  });

  it('[PRP-085] withdraws the project option for co-brokers and without a contact', () => {
    stubFetch();
    const withContact = renderDialog(undefined, contact);
    fireEvent.click(withContact.getByRole('button', { name: /A project/ }));
    fireEvent.click(withContact.getByRole('button', { name: /To Co-Brokers/ }));
    expect(withContact.queryByRole('button', { name: /A project/ })).toBeNull();
    expect(withContact.queryByTestId('project-share-for-contact')).toBeNull();
    cleanup();

    const plain = renderDialog();
    expect(plain.queryByRole('button', { name: /A project/ })).toBeNull();
  });
});

describe('[PRP-105] sharing a Near me search', () => {
  it('resolves every page of it without the position in a URL', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== '/api/properties/search') {
        return Response.json({ data: { token: 't1' } });
      }
      const { page } = JSON.parse(String(init?.body)).params;
      return Response.json({
        data: [{ id: `listing-${page}`, property_code: `L${page}` }],
        pagination: { totalPages: 2 },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ShowcaseShareDialog
          open
          onOpenChange={vi.fn()}
          accountId="a1"
          showcaseSettings={null}
          activeSearchParams="near_lat=12.34&near_lng=56.78&radius_km=5"
          activeSearchLabel="Near me within 5 km"
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      const pages = fetchMock.mock.calls
        .filter(([url]) => url === '/api/properties/search')
        .map(([, init]) => JSON.parse(String(init?.body)).params);
      expect(pages.map(({ page }) => page).sort()).toEqual(['0', '1']);
      expect(pages[1]).toMatchObject({
        near_lat: '12.34',
        status: 'Available',
        is_published: 'true',
      });
    });
    for (const [url] of fetchMock.mock.calls) {
      expect(String(url)).not.toMatch(/near_l|12\.34|56\.78/);
    }
  });
});
