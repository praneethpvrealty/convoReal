import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ListingRow {
  property_id: string;
  title: string;
  property_code: string;
  contacts_count: number;
  last_at: string;
}

const engaged: ListingRow[] = Array.from({ length: 259 }, (_, i) => ({
  property_id: `p${i}`,
  title:
    i === 106
      ? 'Residential Building on 60x40 Plot in Bilekahalli, Bannerghatta Road'
      : `Listing ${i}`,
  property_code: `PROP-${2000 + i}`,
  contacts_count: 2,
  last_at: new Date(Date.UTC(2026, 11, 1) - i * 3_600_000).toISOString(),
}));

const rpc = vi.fn();

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'account-1',
    role: 'viewer',
    userId: 'user-1',
    supabase: { rpc },
  }),
  toErrorResponse: (error: unknown) =>
    Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    ),
}));

import { GET } from './route';
import { filterAudienceListings } from '@/lib/inventory/listing-audience';

async function listings(url: string) {
  const res = await GET(new Request(url));
  expect(res.status).toBe(200);
  return (await res.json()).data as {
    propertyId: string;
    title: string;
  }[];
}

describe('GET /api/properties/audiences [PRP-091]', () => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockImplementation(async (_fn: string, args: { p_limit: number }) => ({
      data: engaged.slice(0, Math.max(args.p_limit, 1)),
      error: null,
    }));
  });

  it('returns every engaged listing by default, so a search finds an older one', async () => {
    const data = await listings('http://test/api/properties/audiences');
    expect(data).toHaveLength(259);
    expect(rpc).toHaveBeenCalledWith('account_audience_listings', {
      p_account_id: 'account-1',
      p_limit: 1000,
    });
    expect(
      filterAudienceListings(
        data.map((d) => ({
          ...d,
          propertyCode: null,
          contactsCount: 0,
          lastAt: null,
        })),
        'Bil'
      ).map((l) => l.propertyId)
    ).toEqual(['p106']);
  });

  it('keeps newest engagement first', async () => {
    const data = await listings('http://test/api/properties/audiences');
    expect(data[0].propertyId).toBe('p0');
  });

  it('honours an explicit smaller limit and caps a larger one', async () => {
    await listings('http://test/api/properties/audiences?limit=10');
    expect(rpc.mock.calls[0][1].p_limit).toBe(10);
    await listings('http://test/api/properties/audiences?limit=99999');
    expect(rpc.mock.calls[1][1].p_limit).toBe(1000);
    await listings('http://test/api/properties/audiences?limit=abc');
    expect(rpc.mock.calls[2][1].p_limit).toBe(1000);
  });
});
