// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Property } from '@/types';
import { PropertyShareDialog } from './property-share-dialog';

const AGENT = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';

const contacts = [
  {
    id: AGENT,
    name: 'Chetan kumar',
    phone: '919800000001',
    classification: 'Agent',
    status: 'active',
    contact_notes: [],
  },
  {
    id: BUYER,
    name: 'Asha Rao',
    phone: '919800000002',
    classification: 'Buyer',
    status: 'active',
    contact_notes: [],
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Bala',
    phone: '919800000003',
    classification: 'Buyer',
    status: 'active',
    contact_notes: [],
  },
];

const PENDING = '44444444-4444-4444-8444-444444444444';
const pending = {
  id: PENDING,
  name: 'Divya Menon',
  phone: '919800000004',
  classification: 'Buyer',
  status: 'pending_review',
  contact_notes: [],
};

function chain(resolve: (asked: string[] | null) => unknown): unknown {
  let asked: string[] | null = null;
  const target = function () {};
  const proxy: unknown = new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then') {
        return (done: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
          Promise.resolve(resolve(asked)).then(done, fail);
      }
      if (prop === 'in') {
        return (column: string, ids: string[]) => {
          if (column === 'id') asked = ids;
          return proxy;
        };
      }
      return () => proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

const client = {
  from: (table: string) =>
    chain((asked) => ({
      data:
        table !== 'contacts'
          ? []
          : asked
            ? [pending].filter((row) => asked.includes(row.id))
            : contacts,
      error: null,
    })),
  rpc: () => chain(() => ({ data: [], error: null })),
};

vi.mock('@/lib/supabase/client', () => ({ createClient: () => client }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u1' },
    accountId: 'a1',
    profile: { full_name: 'Praneeth', phone: '919900000000' },
  }),
}));
vi.mock('@/hooks/useCan', () => ({ useCan: () => true }));
vi.mock('@/lib/contacts/inquired-intent', () => ({
  attachInquiredListingTypes: async (
    _supabase: unknown,
    _account: string,
    rows: unknown[]
  ) => rows,
}));

const property = {
  id: 'p1',
  title: '60x40 Semi-Commercial Plot in BTM 4th Stage',
  type: 'Plot',
  price: 52800000,
  images: [],
  documents: [],
  private_images: [],
  is_published: true,
} as unknown as Property;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({}) }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDialog(ids: string[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PropertyShareDialog
        open
        onOpenChange={() => {}}
        property={property}
        preSelectedContactId={ids.length === 1 ? ids[0] : undefined}
        preSelectedContactIds={ids}
      />
    </QueryClientProvider>
  );
}

describe('PropertyShareDialog opened with people already picked', () => {
  it('[CPL-034] opens on the recipients with the one person the Helper named ticked', async () => {
    renderDialog([AGENT]);
    expect(
      await screen.findByText(/\(1\)/, {}, { timeout: 4000 })
    ).toBeTruthy();
    expect(screen.queryByText(/\(3\)/)).toBeNull();
  });

  it('[CPL-034] loads a picked person who is not in the active list, so the count matches who is shown', async () => {
    renderDialog([AGENT, PENDING]);
    expect(
      await screen.findByText(/\(2\)/, {}, { timeout: 4000 })
    ).toBeTruthy();
    expect(
      await screen.findByText('Divya Menon', {}, { timeout: 4000 })
    ).toBeTruthy();
  });

  it('[CPL-034] ticks every person named, across buyers and agents', async () => {
    renderDialog([AGENT, BUYER]);
    expect(
      await screen.findByText(/\(2\)/, {}, { timeout: 4000 })
    ).toBeTruthy();
  });
});
