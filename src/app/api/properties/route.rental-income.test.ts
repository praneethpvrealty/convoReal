import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FloorTenancy } from '@/lib/inventory/floor-tenancies';
import { propertyEarnsRent } from '@/lib/inventory/earns-rent';

interface Row {
  id: string;
  title: string;
  type: string;
  status: string;
  listing_type: string;
  listing_source: string | null;
  rental_income: number | null;
  roi: number | null;
  floor_tenancies: Partial<FloorTenancy>[];
}

const rows: Row[] = [
  {
    id: 'leased-office',
    title: 'Leased office floor',
    type: 'Office Space',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: 250000,
    roi: null,
    floor_tenancies: [],
  },
  {
    id: 'roi-only-shop',
    title: 'High street shop',
    type: 'Shop',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'agent',
    rental_income: null,
    roi: 6.5,
    floor_tenancies: [],
  },
  {
    id: 'vacant-villa',
    title: 'Lake villa',
    type: 'Villa',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: null,
    roi: null,
    floor_tenancies: [],
  },
  {
    id: 'zero-income-plot',
    title: 'Corner plot',
    type: 'Plot',
    status: 'Available',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: 0,
    roi: 0,
    floor_tenancies: [{ floor: 'Ground Floor', monthly_rent: 0 }],
  },
  {
    id: 'archived-leased',
    title: 'Old leased warehouse',
    type: 'Warehouse',
    status: 'Archived',
    listing_type: 'Sale',
    listing_source: 'owner',
    rental_income: 90000,
    roi: 5,
    floor_tenancies: [],
  },
  {
    id: 'rent-roll-building',
    title: 'Pre-leased building',
    type: 'Commercial Building',
    listing_type: 'Sale',
    status: 'Available',
    listing_source: 'owner',
    rental_income: null,
    roi: null,
    floor_tenancies: [
      { floor: 'Ground Floor', monthly_rent: null, tenant_name: null },
      { floor: '1st Floor', monthly_rent: 180000, tenant_name: null },
    ],
  },
  {
    id: 'tenant-only-building',
    title: 'Hotel building',
    type: 'Commercial Building',
    listing_type: 'Sale',
    status: 'Available',
    listing_source: 'agent',
    rental_income: null,
    roi: null,
    floor_tenancies: [{ floor: 'All floors', tenant_name: 'Lemon Tree' }],
  },
  {
    id: 'vacant-roll-building',
    title: 'Vacant office building',
    type: 'Commercial Building',
    listing_type: 'Sale',
    status: 'Available',
    listing_source: 'owner',
    rental_income: null,
    roi: null,
    floor_tenancies: [
      { floor: '2nd Floor', tenant_name: '  ', area_sqft: 4000 },
    ],
  },
];

const writes: string[] = [];
const earnsRentFilters: unknown[] = [];

function matchesOr(row: Row, filter: string): boolean {
  const term = /title\.ilike\."%(.*?)%"/.exec(filter)?.[1];
  if (term) return row.title.toLowerCase().includes(term.toLowerCase());
  return true;
}

function propertiesQuery() {
  const tests: Array<(row: Row) => boolean> = [];
  const value = (row: Row, column: string) =>
    (row as unknown as Record<string, unknown>)[column];
  const keep = () => query;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const query: any = {
    select: keep,
    order: keep,
    range: keep,
    limit: keep,
    eq: (column: string, expected: unknown) => {
      if (column !== 'account_id')
        tests.push((row) => value(row, column) === expected);
      return query;
    },
    neq: (column: string, expected: unknown) => {
      tests.push((row) => value(row, column) !== expected);
      return query;
    },
    in: (column: string, expected: unknown[]) => {
      tests.push((row) => expected.includes(value(row, column)));
      return query;
    },
    is: (column: string, expected: unknown) => {
      if (column === 'earns_rent') {
        earnsRentFilters.push(expected);
        tests.push(
          (row) =>
            propertyEarnsRent(
              row as unknown as Parameters<typeof propertyEarnsRent>[0]
            ) === expected
        );
      } else {
        tests.push((row) => (value(row, column) ?? null) === expected);
      }
      return query;
    },
    or: (filter: string) => {
      tests.push((row) => matchesOr(row, filter));
      return query;
    },
    update: () => {
      writes.push('update');
      return query;
    },
    insert: () => {
      writes.push('insert');
      return query;
    },
    then: <T>(onfulfilled: (value: unknown) => T | PromiseLike<T>) => {
      const data = rows.filter((row) => tests.every((test) => test(row)));
      return Promise.resolve({ data, error: null, count: data.length }).then(
        onfulfilled
      );
    },
  };
  return query;
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'account-1',
    role: 'viewer',
    userId: 'user-1',
    supabase: { from: () => propertiesQuery() },
  }),
  toErrorResponse: (error: unknown) =>
    Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/agents/source-inventory-sync', () => ({
  syncAgentSourceInventory: vi.fn(),
}));

import { GET } from './route';

async function listedIds(queryString: string): Promise<string[]> {
  const response = await GET(
    new Request(`http://test/api/properties?${queryString}`)
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: Row[] };
  return body.data.map((row) => row.id).sort();
}

beforeEach(() => {
  writes.length = 0;
  earnsRentFilters.length = 0;
});

describe('GET /api/properties rental_income_only filter', () => {
  it('[PRP-094] keeps listings with a rental income, an ROI or an earning rent-roll floor', async () => {
    expect(await listedIds('rental_income_only=true')).toEqual([
      'archived-leased',
      'leased-office',
      'rent-roll-building',
      'roi-only-shop',
      'tenant-only-building',
    ]);
  });

  it('[PRP-094] drops a rent roll whose floors carry no rent and no tenant', async () => {
    const ids = await listedIds('rental_income_only=true');
    expect(ids).not.toContain('vacant-roll-building');
    expect(ids).not.toContain('zero-income-plot');
    expect(ids).not.toContain('vacant-villa');
  });

  it('[PRP-094] filters on the earns_rent computed field', async () => {
    await listedIds('rental_income_only=true');
    expect(earnsRentFilters).toEqual([true]);
  });

  it('[PRP-094] narrows together with the party, status and search filters', async () => {
    expect(
      await listedIds(
        'rental_income_only=true&listing_source=owner&exclude_archived=true'
      )
    ).toEqual(['leased-office', 'rent-roll-building']);
    expect(await listedIds('rental_income_only=true&search=street')).toEqual([
      'roi-only-shop',
    ]);
  });

  it('[PRP-094] applies the same rule as a rent-yielding search, once', async () => {
    expect(await listedIds('search=pre-leased')).toEqual(
      await listedIds('rental_income_only=true')
    );
    earnsRentFilters.length = 0;
    await listedIds('rental_income_only=true&search=pre-leased');
    expect(earnsRentFilters).toEqual([true]);
  });

  it('[PRP-094] leaves the list unfiltered without the param or with any other value', async () => {
    expect(await listedIds('')).toHaveLength(rows.length);
    expect(await listedIds('rental_income_only=false')).toHaveLength(
      rows.length
    );
  });

  it('[PRP-094] writes nothing', async () => {
    await listedIds('rental_income_only=true');
    expect(writes).toEqual([]);
  });
});
