// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';

const cardRenders = vi.hoisted(() => ({ count: 0 }));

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
vi.mock('@/components/showcase/property-rating-bar', () => ({
  HIGH_INTEREST_RATING: 7,
  PropertyRatingBar: ({
    compact,
    onHide,
  }: {
    compact?: boolean;
    onHide?: () => void;
  }) => {
    if (!compact) return null;
    cardRenders.count += 1;
    return <button onClick={onHide}>Not for me</button>;
  },
}));

import { ShowcaseView } from './showcase-view';

const listings = [1, 2, 3].map(
  (index) =>
    ({
      id: `p-${index}`,
      account_id: 'acct-1',
      title: `Listing number ${index}`,
      description: '',
      price: 10000000,
      location: 'Bengaluru',
      city: 'Bengaluru',
      type: 'Villa',
      status: 'Available',
      listing_type: 'Sale',
      is_published: true,
      features: [],
      images: [],
      created_at: `2026-10-0${index}T10:00:00.000Z`,
    }) as unknown as Property
);

const card = (title: string) =>
  screen
    .getAllByText(title)
    .map((el) => el.closest<HTMLElement>('.showcase-listing-card'))
    .find((el) => el !== null)!;

beforeEach(() => {
  cardRenders.count = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [] }),
      } as Response)
    )
  );
  render(
    <ShowcaseView
      properties={listings}
      settings={{ contact_phone: '919900000000' } as ShowcaseSettings}
      accountId="acct-1"
      disableSavedState
    />
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[PRP-102] showcase grid card', () => {
  it('draws no card again when a listing opens or closes', () => {
    cardRenders.count = 0;
    fireEvent.click(
      within(card('Listing number 2')).getByRole('button', { name: 'Details' })
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Listing number 2' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enquire' })).toBeTruthy();
    fireEvent.click(document.querySelector('.fixed.inset-0 button')!);
    expect(screen.queryByRole('button', { name: 'Enquire' })).toBeNull();
    expect(cardRenders.count).toBe(0);
  });

  it('draws only the shortlisted card again', () => {
    cardRenders.count = 0;
    fireEvent.click(
      screen.getByRole('button', { name: 'Shortlist Listing number 1' })
    );
    expect(
      screen
        .getByRole('button', { name: 'Shortlist Listing number 1' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(cardRenders.count).toBe(1);
  });

  it('acts on the latest state from a card that has not been drawn again', () => {
    fireEvent.click(within(card('Listing number 1')).getByText('Not for me'));
    fireEvent.click(within(card('Listing number 2')).getByText('Not for me'));
    const undo = screen.getAllByRole('button', { name: 'Show property again' });
    expect(undo).toHaveLength(2);
    fireEvent.click(undo[0]);
    expect(
      screen.getAllByRole('button', { name: 'Show property again' })
    ).toHaveLength(1);
    expect(
      JSON.parse(window.localStorage.getItem('visitor_interests')!)
    ).toEqual({ 'p-1': 'not_interested' });
  });
});
