import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Property } from '@/types';
import { findLiveListingOffer } from './listing-offer';

const shareableListings = vi.hoisted(() => vi.fn());
vi.mock('@/lib/inventory/tracked-listing-links', () => ({ shareableListings }));
vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountShowcaseBase: async () => 'https://show.test',
}));

const builder = {
  select: () => builder,
  eq: () => builder,
  maybeSingle: async () => ({ data: { currency: 'INR' }, error: null }),
};
const ctx = {
  supabase: { from: () => builder } as unknown as SupabaseClient,
  accountId: 'acct-1',
};
const listing = {
  id: 'p1',
  title: 'Corner plot in Harbour View',
  property_code: 'HV-1',
  status: 'Available',
  price: 61_200_000,
  project: 'Harbour View',
} as unknown as Property;

describe('findLiveListingOffer', () => {
  beforeEach(() => shareableListings.mockReset());

  it('[CPL-047] gives the price and the public page', async () => {
    shareableListings.mockResolvedValue({ listed: [listing], withheld: 0 });
    const offer = await findLiveListingOffer(ctx, 'p1', false);
    expect(offer?.facts).toContain('6.12 Cr');
    expect(offer?.url).toBe('https://show.test?property_id=HV-1');
  });

  it('[CPL-047] never gives a confidential listing’s price or project', async () => {
    shareableListings.mockResolvedValue({
      listed: [{ ...listing, showcase_visibility: 'teaser' }],
      withheld: 0,
    });
    const offer = await findLiveListingOffer(ctx, 'p1', false);
    expect(offer?.facts).toContain('Confidential listing');
    expect(offer?.facts).not.toMatch(/6\.12|Harbour View/);
  });

  it('[CPL-047] gives nothing for a listing these people may not open', async () => {
    shareableListings.mockResolvedValue({ listed: [], withheld: 1 });
    expect(await findLiveListingOffer(ctx, 'p1', true)).toBeNull();
    expect(shareableListings).toHaveBeenCalledWith(ctx, ['p1'], {
      classification: 'Agent',
    });
  });
});
