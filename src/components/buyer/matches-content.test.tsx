// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

import { BuyerMatchesContent } from './matches-content';

function card(id: string, title: string) {
  return {
    score: 80,
    reasons: [],
    agency_name: 'Aryavarta',
    showcase_path: `/?property_id=${id}`,
    property: {
      id,
      title,
      price: 90000000,
      location: 'Jayanagar',
      sublocality: 'Jayanagar',
      city: 'Bengaluru',
      type: 'Commercial Building',
      listing_type: 'Sale',
      rent_per_month: null,
      bedrooms: null,
      bathrooms: null,
      area_sqft: null,
      area_unit: null,
      images: [],
    },
  };
}

const ownerCard = {
  event_id: 'e1',
  agency_name: 'Aryavarta',
  score: 70,
  chips: [],
  listing: {
    type: 'Villa',
    listing_type: 'Sale',
    locality: 'Hebbal',
    city: 'Bengaluru',
    price_band: '₹2–3 Cr',
    rent_band: null,
    bedrooms: 4,
    area_sqft: null,
    area_unit: null,
  },
};

function renderMatches() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <BuyerMatchesContent />
    </QueryClientProvider>
  );
}

function mockFeed(responses: Record<string, unknown>) {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve({
      ok: url in responses,
      json: () => Promise.resolve(responses[url]),
    })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('buyer portal rental income filter', () => {
  it('[PRP-094] refetches matches that earn rent and hides owner matches', async () => {
    const fetchMock = mockFeed({
      '/api/buyer/matches': {
        curated: [
          card('leased', 'Leased Office Tower'),
          card('vacant', 'Vacant Lake Villa'),
        ],
        deal_mode: [ownerCard],
        pool_capped: false,
        has_preferences: true,
      },
      '/api/buyer/matches?rental_income_only=true': {
        curated: [card('leased', 'Leased Office Tower')],
        deal_mode: [],
        pool_capped: false,
        has_preferences: true,
      },
    });
    renderMatches();
    await screen.findByText('Vacant Lake Villa');
    expect(screen.getByText('Direct from owners')).toBeTruthy();

    const toggle = screen.getByRole('button', { name: 'Rental income' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);

    await screen.findByText(/hidden while Rental income is on/);
    expect(screen.queryByText('Vacant Lake Villa')).toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/buyer/matches?rental_income_only=true'
    );
    expect(
      screen
        .getByRole('button', { name: 'Rental income' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(screen.getByText('Leased Office Tower')).toBeTruthy();
    expect(screen.queryByText('Direct from owners')).toBeNull();
    expect(screen.getByText(/hidden while Rental income is on/)).toBeTruthy();
  });

  it('[PRP-094] names the filter when no match earns rent and turns it off', async () => {
    mockFeed({
      '/api/buyer/matches': {
        curated: [card('vacant', 'Vacant Lake Villa')],
        deal_mode: [],
        pool_capped: false,
        has_preferences: true,
      },
      '/api/buyer/matches?rental_income_only=true': {
        curated: [],
        deal_mode: [],
        pool_capped: false,
        has_preferences: true,
      },
    });
    renderMatches();
    await screen.findByText('Vacant Lake Villa');
    fireEvent.click(screen.getByRole('button', { name: 'Rental income' }));
    await screen.findByText('None of your matches earn rent yet');
    fireEvent.click(screen.getByRole('button', { name: 'Show all matches' }));
    await screen.findByText('Vacant Lake Villa');
  });

  it('[PRP-094] is not offered before the buyer has a brief', async () => {
    mockFeed({
      '/api/buyer/matches': {
        curated: [],
        deal_mode: [],
        pool_capped: false,
        has_preferences: false,
      },
    });
    renderMatches();
    await screen.findByText(/Tell us what you/);
    expect(screen.queryByRole('button', { name: 'Rental income' })).toBeNull();
  });

  it('[PRP-094] never shows the unfiltered feed as filtered when the filtered load fails', async () => {
    mockFeed({
      '/api/buyer/matches': {
        curated: [card('vacant', 'Vacant Lake Villa')],
        deal_mode: [ownerCard],
        pool_capped: false,
        has_preferences: true,
      },
    });
    renderMatches();
    await screen.findByText('Vacant Lake Villa');
    fireEvent.click(screen.getByRole('button', { name: 'Rental income' }));
    await screen.findByText('Could not load your rental income matches.');
    expect(screen.queryByText('Vacant Lake Villa')).toBeNull();
    expect(screen.queryByText('Direct from owners')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all matches' }));
    await screen.findByText('Vacant Lake Villa');
    expect(
      screen
        .getByRole('button', { name: 'Rental income' })
        .getAttribute('aria-pressed')
    ).toBe('false');
  });
});
