// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MatchEvent } from '@/types';

const auth = vi.hoisted(() => ({ isReadOnly: true, loading: false }));
vi.mock('@/hooks/useCan', () => ({
  useCan: (action: string) =>
    !auth.loading &&
    (action === 'make-changes' ? !auth.isReadOnly : auth.isReadOnly),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { DirectOwnerCard } from './direct-owner-card';

const event = {
  id: 'event-1',
  property_id: 'p-1',
  source: 'deal_mode',
  created_at: '2027-01-01T10:00:00Z',
  matches: [{ id: 'b-1', name: 'Invented Buyer', score: 82, chips: [] }],
  subject_snapshot: {
    type: 'Villa',
    listing_type: 'Sale',
    locality: 'Invented Nagar',
    bedrooms: 3,
    deal_mode: 'soft',
  },
} as unknown as MatchEvent;

const READ_ONLY_NOTE =
  'Your access is read-only, so you cannot unlock this owner.';

let unlocked: boolean;
let bids: Record<string, unknown>[];
let escrow: Record<string, unknown> | null;

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => ({
  ok: true,
  json: async () => {
    if (url.startsWith('/api/bids')) return { bids };
    if (url.startsWith('/api/deal-rooms')) {
      return { room: { id: 'room-1' }, escrow };
    }
    return unlocked || init?.method === 'POST'
      ? {
          unlocked: true,
          property: {
            title: 'Invented Lake View Villa',
            listing_type: 'Sale',
            price: 5000000,
          },
          owner: { name: 'Invented Owner', phone: '+910000000009' },
          managing_agency: 'Invented Agency',
        }
      : { unlocked: false };
  },
}));

const show = () =>
  render(
    <DirectOwnerCard event={event} onDismiss={() => {}} dismissing={false} />
  );
const loaded = (url: string) =>
  waitFor(() => expect(fetchMock).toHaveBeenCalledWith(url));
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const button = (name: string | RegExp) =>
  screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const posts = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');

beforeEach(() => {
  auth.isReadOnly = true;
  auth.loading = false;
  unlocked = true;
  bids = [];
  escrow = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[ACC-048] the direct owner card for a read-only member', () => {
  it('shows the unlock but does not let them use it, and says why', async () => {
    unlocked = false;
    show();
    await loaded('/api/match-unlocks?property_id=p-1');
    const unlock = button(/Unlock owner details/);
    expect(unlock?.disabled).toBe(true);
    fireEvent.click(unlock!);
    expect(posts()).toEqual([]);
    expect(screen.getByText(READ_ONLY_NOTE)).toBeTruthy();
  });

  it('shows an unlocked owner without the offer form', async () => {
    show();
    expect(await screen.findByText('Owner: Invented Owner')).toBeTruthy();
    await loaded('/api/bids?property_id=p-1');
    await settle();
    expect(screen.queryByText('Place an offer (free)')).toBeNull();
    expect(button('Send offer to owner')).toBeNull();
  });

  it('shows a live offer without the buttons that change it', async () => {
    bids = [{ id: 'bid-1', amount: 5000000, status: 'pending' }];
    show();
    expect(await screen.findByText(/Your offer:/)).toBeTruthy();
    expect(button('Withdraw offer')).toBeNull();
  });

  it('shows a counter-offer without the buttons that answer it', async () => {
    bids = [
      {
        id: 'bid-1',
        amount: 5000000,
        status: 'countered',
        counter_amount: 5500000,
      },
    ];
    show();
    expect(await screen.findByText(/Owner countered at/)).toBeTruthy();
    expect(button('Accept counter')).toBeNull();
    expect(button('Walk away')).toBeNull();
  });

  it('shows a Token Safe with its actions disabled', async () => {
    bids = [{ id: 'bid-1', amount: 5000000, status: 'accepted' }];
    escrow = {
      id: 'escrow-1',
      amount_minor: 20000000,
      provider: 'direct',
      status: 'proposed',
      proposed_by: 'owner',
    };
    show();
    const accept = await screen.findByText('Accept terms');
    expect(accept.closest('fieldset')?.disabled).toBe(true);
    expect(screen.getByText('Token Safe')).toBeTruthy();
  });

  it('offers no Token Safe proposal when there is none', async () => {
    bids = [{ id: 'bid-1', amount: 5000000, status: 'accepted' }];
    show();
    await loaded('/api/deal-rooms?bid_id=bid-1');
    await settle();
    expect(screen.queryByText('Propose Token Safe')).toBeNull();
  });
});

describe('[ACC-048] the direct owner card for an ordinary agent', () => {
  beforeEach(() => {
    auth.isReadOnly = false;
  });

  it('can unlock an owner', async () => {
    unlocked = false;
    show();
    await loaded('/api/match-unlocks?property_id=p-1');
    fireEvent.click(button(/Unlock owner details/)!);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(screen.queryByText(READ_ONLY_NOTE)).toBeNull();
  });

  it('is not told their access is read-only while their profile loads', async () => {
    auth.loading = true;
    unlocked = false;
    show();
    await loaded('/api/match-unlocks?property_id=p-1');
    expect(button(/Unlock owner details/)?.disabled).toBe(true);
    expect(screen.queryByText(READ_ONLY_NOTE)).toBeNull();
  });

  it('can place an offer', async () => {
    show();
    expect(await screen.findByText('Place an offer (free)')).toBeTruthy();
    expect(button('Send offer to owner')?.disabled).toBe(false);
  });

  it.each([
    ['pending', ['Withdraw offer']],
    ['countered', ['Accept counter', 'Walk away']],
  ])('can act on a %s offer', async (status, names) => {
    bids = [{ id: 'bid-1', amount: 5000000, status, counter_amount: 5500000 }];
    show();
    await screen.findByText(/Your offer:/);
    for (const name of names) expect(button(name)?.disabled).toBe(false);
  });

  it('can propose a Token Safe', async () => {
    bids = [{ id: 'bid-1', amount: 5000000, status: 'accepted' }];
    show();
    const propose = await screen.findByText('Propose Token Safe');
    expect(propose.closest('fieldset')?.disabled).toBe(false);
  });
});
