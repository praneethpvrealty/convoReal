// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MatchEvent } from '@/types';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/den/token-safe-panel', () => ({
  TokenSafePanel: () => <p>mock token safe</p>,
}));

import { DirectOwnerCard } from './direct-owner-card';

const OPEN = {
  unlocked: true,
  property: {
    title: 'Invented Lake View Villa',
    location: '12 Invented Street',
    listing_type: 'Sale',
    price: 5000000,
  },
  owner: { name: 'Invented Owner', phone: '+910000000009' },
  managing_agency: 'Invented Agency',
};
const CLOSED = { unlocked: true, unavailable: 'Sold' };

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

let unlockReply: unknown;
let postReply: unknown;
let bids: { id: string; amount: number; status: string }[];

beforeEach(() => {
  bids = [];
  postReply = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = (body: unknown) => ({ ok: true, json: async () => body });
      if (url.endsWith('/accept-counter')) {
        bids = [{ ...bids[0], status: 'accepted' }];
        unlockReply = OPEN;
        return reply({ bid: bids[0] });
      }
      if (url.startsWith('/api/bids')) return reply({ bids });
      if (url.startsWith('/api/deal-rooms')) {
        return reply({ room: { id: 'room-1' }, escrow: null });
      }
      return reply(init?.method === 'POST' ? postReply : unlockReply);
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = () =>
  render(
    <DirectOwnerCard event={event} onDismiss={() => {}} dismissing={false} />
  );

describe('[RDR-007] the direct owner card', () => {
  it('shows the details and the offer form of an unlocked property', async () => {
    unlockReply = OPEN;
    show();
    expect(await screen.findByText('Invented Lake View Villa')).toBeTruthy();
    expect(screen.getByText('Owner: Invented Owner')).toBeTruthy();
    expect(await screen.findByText('Place an offer (free)')).toBeTruthy();
  });

  it('offers the unlock on a property nobody has unlocked', async () => {
    unlockReply = { unlocked: false };
    show();
    expect(
      await screen.findByText('Unlock owner details — 75 credits')
    ).toBeTruthy();
  });

  it('says an unlocked property is sold, with nothing to pay for or offer on', async () => {
    unlockReply = CLOSED;
    show();
    expect(await screen.findByText('Sold')).toBeTruthy();
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith('/api/bids?property_id=p-1')
    );
    expect(screen.queryByText(/Unlock/)).toBeNull();
    expect(screen.queryByText('Owner details locked')).toBeNull();
    expect(screen.queryByText('Place an offer (free)')).toBeNull();
  });

  it('keeps a live offer withdrawable after the sale', async () => {
    unlockReply = CLOSED;
    bids = [{ id: 'bid-1', amount: 5000000, status: 'pending' }];
    show();
    fireEvent.click(await screen.findByText('Withdraw offer'));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith('/api/bids/bid-1/withdraw', {
        method: 'POST',
      })
    );
    await waitFor(() =>
      expect(screen.queryByText('Withdraw offer')).toBeNull()
    );
    expect(screen.queryByText('Place an offer (free)')).toBeNull();
  });

  it('opens the details again when a counter-offer is accepted', async () => {
    unlockReply = CLOSED;
    bids = [
      {
        id: 'bid-1',
        amount: 5000000,
        status: 'countered',
        counter_amount: 5500000,
      } as (typeof bids)[number],
    ];
    show();
    fireEvent.click(await screen.findByText('Accept counter'));
    expect(await screen.findByText('Owner: Invented Owner')).toBeTruthy();
    expect(await screen.findByText('mock token safe')).toBeTruthy();
  });

  it('closes, with no unlock message, when a teammate had unlocked a property that is now sold', async () => {
    unlockReply = { unlocked: false };
    postReply = { ...CLOSED, already: true };
    show();
    fireEvent.click(
      await screen.findByText('Unlock owner details — 75 credits')
    );
    expect(await screen.findByText('Sold')).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith(
      'This property is no longer available.'
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});
