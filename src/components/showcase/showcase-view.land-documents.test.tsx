// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';
import { toPublicListingView } from '@/lib/inventory/showcase-visibility';

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
    )
  );
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co';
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

function row(extra: Partial<Property>): Property {
  return {
    id: 'prop-1',
    account_id: 'acct-1',
    title: '10490 Sq.Ft. Plot in Upkar Layout',
    price: 45107000,
    location: 'Upkar layout, Thirumagondanahalli',
    sublocality: 'Upkar Layout',
    city: 'Bengaluru',
    type: 'Residential Land/ Plot',
    status: 'Available',
    listing_type: 'Sale',
    is_published: true,
    features: [],
    images: [],
    property_code: 'PROP-2576',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...extra,
  } as unknown as Property;
}

const settings = {
  id: 's1',
  account_id: 'acct-1',
  is_active: true,
  contact_phone: '+919900277111',
} as unknown as ShowcaseSettings;

function renderPublished(extra: Partial<Property>) {
  const property = toPublicListingView(row(extra), { revealExact: false });
  return render(
    <ShowcaseView
      properties={[property]}
      settings={settings}
      accountId="acct-1"
      initialPropertyId={property.id}
      disableSavedState
    />
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('showcase detail — land documents', () => {
  it('[MED-005] shows which land papers exist and offers the request, never the files', () => {
    const { container } = renderPublished({
      floor_plans: [
        {
          floor: 'E-Khata',
          image: 'property-documents/acct-1/khata.pdf',
          area_sqft: null,
          notes: null,
        },
        {
          floor: 'Sale Deed',
          image: 'property-documents/acct-1/deed.pdf',
          area_sqft: null,
          notes: null,
        },
      ],
    });
    const chips = screen.getByTestId('land-document-types');
    expect(chips.textContent).toContain('Land Documents Available');
    expect(chips.textContent).toContain('E-Khata');
    expect(chips.textContent).toContain('Sale Deed');
    expect(screen.getByText('Request Property Documents')).toBeTruthy();
    expect(container.innerHTML).not.toContain('khata.pdf');
    expect(container.innerHTML).not.toContain('deed.pdf');
  });

  it('[MED-005] shows no paper list for a land listing without documents', () => {
    renderPublished({});
    expect(screen.queryByTestId('land-document-types')).toBeNull();
  });
});
